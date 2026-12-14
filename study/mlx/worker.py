"""One isolated stage of run.py. Never writes to the checkpoint or checkout."""
import copy
import json
import math
import os
from pathlib import Path
import random
import sys

from run import HERE, STUDY, data, digest, read, require, save, sha

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
from transformers import AutoTokenizer


PLAN = read(STUDY / "plan.json")
LOCK = sha(STUDY / "fingerprints.json")
ADAPTER = "astra-head-r4.safetensors"
FEATURES = "dev-features.safetensors"


def encode(tokenizer, messages):
    return tokenizer.apply_chat_template(
        messages, tokenize=True, enable_thinking=False,
        add_generation_prompt=True, return_dict=False,
    )


def load_model(model_dir):
    # The study used the Qwen4 compatibility layer bundled with oMLX.
    from omlx.patches.mlx_vlm_qwen4_exp_compat import configure_qwen4_exp_runtime
    configure_qwen4_exp_runtime(model_dir, mode="mmap", mtp_enabled=False)
    from omlx.engine.vlm import _force_qwen4_exp_sanitize_on_load
    import mlx_vlm

    mx.set_memory_limit(42 * 1024**3)
    with _force_qwen4_exp_sanitize_on_load(model_dir):
        base, _ = mlx_vlm.load(str(model_dir), lazy=True, trust_remote_code=False)
    lm = base.language_model
    lm.eval()
    lm.freeze()
    require(isinstance(lm.lm_head, nn.QuantizedLinear), "Expected a quantized head")
    return lm


def head(model_dir):
    # Only the seventh shard is needed for the gradient updates.
    weights = mx.load(str(model_dir / "model-00007-of-00007.safetensors"))
    layer = nn.QuantizedLinear(64, 1, bias=False, group_size=64, bits=4, mode="affine")
    for key in ("weight", "biases", "scales"):
        layer[key] = weights["lm_head." + key]
    layer.freeze()
    require(layer.weight.shape == (248320, 256) and
            layer.scales.shape == layer.biases.shape == (248320, 32),
            "Unexpected output layer shape")
    config = read(model_dir / "config.json")["quantization"]
    require((config["group_size"], config["mode"], config["bits"]) == (64, "affine", 4),
            "Incompatible quantization")
    return layer


def check_head(lm, model_dir, work):
    # Verify the isolated training projection matches the inference engine.
    original, separate = lm.lm_head, head(model_dir)
    require(original.bits == 4 and original.group_size == 64 and
            original.mode == "affine" and "bias" not in original, "Unexpected LM head")
    for key in ("weight", "scales", "biases"):
        require(original[key].dtype == separate[key].dtype and
                mx.array_equal(original[key], separate[key]).item(), f"Different {key}")
    sample = mx.load(str(work / FEATURES))["X"][:2, :].astype(mx.bfloat16)
    require(mx.array_equal(original(sample), separate(sample)).item(), "Head logits differ")


def hidden(lm, tokens, cache):
    offset = cache[lm.model.fa_idx].offset
    pos = mx.arange(offset, offset + len(tokens))[None, None, :]
    positions = mx.broadcast_to(pos, (3, 1, len(tokens)))
    return lm.model(mx.array([tokens]), cache=cache, position_ids=positions)


def prefix(batch):
    # Match the original segmentation exactly, including the six-token overlap
    # left for each suffix. Cache segmentation can affect low-precision logits.
    common = os.path.commonprefix(batch)
    require(len(common) > 220, "Unexpected common prompt prefix")
    return common[:-6]


def prime(lm, tokens):
    cache = lm.make_cache()
    mx.eval(hidden(lm, tokens, cache))
    return cache


def features(model_dir, work, tok):
    training, validation = data("dev")
    pairs = training + validation
    inputs = [encode(tok, messages) for messages, _ in pairs]
    end = tok.convert_tokens_to_ids("<|im_end|>")
    targets = [tok.encode(y, add_special_tokens=False) + [end] for _, y in pairs]
    common = prefix(inputs)
    require(len(common) == 516 and max(map(len, targets)) == 3, "Different tokenization")
    lm = load_model(model_dir)
    cache = prime(lm, common)
    states = []
    for i, (prompt, answer) in enumerate(zip(inputs, targets), 1):
        # Teacher forcing: each saved state precedes the corresponding
        # answer token. Include the end marker in the loss, never the prompt.
        suffix = prompt[len(common):] + answer[:-1]
        state = hidden(lm, suffix, copy.deepcopy(cache))[0, -len(answer):, :]
        state = mx.contiguous(state.astype(mx.float32))
        mx.eval(state)
        states.append(state)
        if i % 50 == 0:
            print(f"Features: {i}/{len(pairs)}")

    X = mx.concatenate(states, axis=0)
    y = mx.array([token for answer in targets for token in answer])
    counts = list(map(len, targets))
    require(X.shape == (len(y), 2048) and mx.isfinite(X).all().item(), "Bad feature matrix")
    require(sum(counts[:len(training)]) == 925 and len(y) == 1235, "Unexpected answer lengths")
    mx.save_safetensors(str(work / FEATURES), {"X": X, "y": y, "sizes": mx.array(counts)},
                        metadata={"lock": LOCK, "split": str(len(training))})


def corrected(logits, h, params):
    change = ((h.astype(mx.float32) @ params["A"]) @ params["B"]) * (PLAN["alpha"] / PLAN["rank"])
    return logits + change.astype(logits.dtype)


def rain_example(projection, params, row, tok, work):
    # One old validation example. Never use this to select the checkpoint.
    messages, gold = data("dev")[1][41]
    require(gold == "weather" and "西貢" in messages[1]["content"], "Changed rain example")
    labels = {s: tok.encode(s, add_special_tokens=False) for s in ("weather", "defer")}
    require(all(len(ids) == 1 for ids in labels.values()), "Expected single-token labels")
    base = projection(row)
    result = {}
    for name, scores in (("B", base), ("C", corrected(base, row, params))):
        result[name] = {k: scores[0, ids[0]].item() for k, ids in labels.items()}
        result[name]["top"] = tok.decode([mx.argmax(scores, axis=-1).item()])
    print("Validation #42:", result)
    save(work / "rain.json", result)


def train(model_dir, work, tok):
    dev, meta = mx.load(str(work / FEATURES), return_metadata=True)
    require(meta["lock"] == LOCK and int(meta["split"]) == 418, "Unexpected development data")
    sizes = dev["sizes"].tolist()
    n = sum(sizes[:418])
    X, y = dev["X"].astype(mx.bfloat16), dev["y"]
    require(n == 925 and len(y) == 1235, "Unexpected number of tokens")
    projection = head(model_dir)
    seed, rank, batch = PLAN["seed"], PLAN["rank"], PLAN["batch_tokens"]
    rng = random.Random(seed)
    mx.random.seed(seed)
    params = {"A": mx.random.normal((2048, rank)) / math.sqrt(2048),
              "B": mx.zeros((rank, 248320))}
    opt = optim.Adam(learning_rate=PLAN["learning_rate"])

    def loss(p, x, target):
        scores = corrected(projection(x), x, p).astype(mx.float32)
        return nn.losses.cross_entropy(scores, target, reduction="mean")

    loss_grad = mx.value_and_grad(loss)

    def validate(p):
        total = 0.0
        for j in range(n, len(y), batch):
            x = X[j:j+batch]
            total += len(x) * loss(p, x, y[j:j+batch]).item()
        return total / (len(y) - n)

    baseline = validate(params)
    best, history = math.inf, []
    for epoch in range(1, PLAN["epochs"] + 1):
        order = list(range(n))
        rng.shuffle(order)
        total = 0.0
        for j in range(0, n, batch):
            idx = mx.array(order[j:j+batch])
            value, grads = loss_grad(params, X[idx], y[idx])
            if j == 0:
                norm = mx.linalg.norm(grads["B"]).item()
                require(norm > 0 and math.isfinite(norm), "Invalid gradient")
            params = opt.apply_gradients(grads, params)
            mx.eval(value, params, opt.state)
            total += value.item() * len(idx)
        score = validate(params)
        require(math.isfinite(score) and math.isfinite(total), "Non-finite training loss")
        history.append({"epoch": epoch, "train": total / n, "val": score, "first_gradient_norm": norm})
        print(history[-1])
        if score < best:
            best, chosen, saved = score, epoch, dict(params)

    require(mx.linalg.norm(saved["B"]).item() > 0, "Empty update")
    path = work / ADAPTER
    mx.save_safetensors(str(path), saved, metadata={
        "experiment": LOCK, "epoch": str(chosen), "base": PLAN["model"],
        "target": "language_model.lm_head", "rank": str(rank), "alpha": str(PLAN["alpha"]),
    })
    restored = mx.load(str(path))
    require(all(mx.array_equal(restored[k], v).item() for k, v in saved.items()), "Save failed")
    save(work / "fit.json", {
        "experiment": LOCK, "base_val": baseline, "training": history, "epoch": chosen,
        "adapter": sha(path), "bytes": path.stat().st_size,
        "parameters": sum(int(v.size) for v in saved.values()),
    })
    pos = sum(sizes[:418+41])
    rain_example(projection, restored, X[pos:pos+1], tok, work)


def generate(lm, tok, cache, suffix, variants):
    # B and C share a cache only until their generated tokens diverge.
    state = {arm: [] for arm in variants}
    ends = {tok.eos_token_id, tok.convert_tokens_to_ids("<|im_end|>")}
    result = {}

    def advance(current, inputs, group):
        h = hidden(lm, inputs, current)[:, -1, :]
        base = lm.lm_head(h)
        next_ids = {}
        for arm in group:
            params = variants[arm]
            scores = base if params is None else corrected(base, h, params)
            next_ids[arm] = mx.argmax(scores, axis=-1)
        mx.eval(*next_ids.values())
        branches = {}
        for arm, token in next_ids.items():
            idx = token.item()
            if idx in ends:
                result[arm] = (tok.decode(state[arm]).strip(), "eos")
                continue
            state[arm].append(idx)
            text = tok.decode(state[arm])
            if "\n" in text:
                result[arm] = (text.split("\n")[0].strip(), "newline")
            elif len(state[arm]) >= 8:
                result[arm] = ("", "limit")
            else:
                branches.setdefault(idx, []).append(arm)
        for token, keys in branches.items():
            branch = current if len(branches) == 1 else copy.deepcopy(current)
            advance(branch, [token], keys)

    advance(cache, suffix, list(variants))
    return result


def infer(model_dir, work, tok):
    messages = data("infer")
    labels = set(data("info")["classes"])
    fit = read(work / "fit.json")
    require(fit["experiment"] == LOCK and fit["adapter"] == sha(work / ADAPTER),
            "Unexpected adapter")
    weights, meta = mx.load(str(work / ADAPTER), return_metadata=True)
    require(meta["experiment"] == LOCK and int(meta["epoch"]) == fit["epoch"],
            "Adapter metadata mismatch")
    inputs = [[encode(tok, pair[j]) for pair in messages] for j in range(2)]
    common = [prefix(group) for group in inputs]
    require(list(map(len, common)) == [431, 516], "Unexpected prefix lengths")
    require(common[1] == prefix([encode(tok, m) for part in data("dev") for m, _ in part]),
            "The training and inference prefixes differ")
    lm = load_model(model_dir)
    check_head(lm, model_dir, work)
    caches = [prime(lm, p) for p in common]
    with (work / "raw-results.jsonl").open("x", encoding="utf-8") as f:
        for i, pair in enumerate(messages):
            row = {"id": i+1, "qhash": digest(pair), "lock": LOCK, "adapter": fit["adapter"]}
            for j in (i % 2, 1 - i % 2):
                variants = {"B": None, "C": weights} if j else {"A": None}
                suffix = inputs[j][i][len(common[j]):]
                predictions = generate(lm, tok, copy.deepcopy(caches[j]), suffix, variants)
                for arm, (text, end) in predictions.items():
                    row[arm] = {"got": text if text in labels else "skip",
                                "end": end, "prediction": text}
            require(all(arm in row for arm in "ABC"), "Incomplete prediction")
            print(json.dumps(row, ensure_ascii=False), file=f, flush=True)
            if (i + 1) % 20 == 0:
                print(f"Inference: {i + 1}/{len(messages)}")


def main():
    stage, checkpoint, output = sys.argv[1:]
    model_dir, work = Path(checkpoint).resolve(), Path(output).resolve()
    manifest = read(work / "replication.json")
    require(manifest["experiment"] == LOCK and all(
        manifest["sources"][name] == sha(HERE / name)
        for name in ("dataset.mjs", "run.py", "worker.py")), "Replication code changed")
    outputs = {"features": [FEATURES], "train": [ADAPTER, "fit.json", "rain.json"],
               "infer": ["raw-results.jsonl"]}
    require(all(not os.path.lexists(work / name) for name in outputs[stage]),
            "Refusing to overwrite previous outputs")
    mx.set_cache_limit(512 * 1024**2)
    tokenizer = AutoTokenizer.from_pretrained(
        str(model_dir), local_files_only=True, trust_remote_code=False)
    {"features": features, "train": train, "infer": infer}[stage](model_dir, work, tokenizer)
    print(f"{stage} MLX peak: {mx.get_peak_memory() / 2**30:.2f} GiB")


if __name__ == "__main__":
    main()
