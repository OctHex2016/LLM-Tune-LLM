"""Check the paper inputs, or launch a separate local MLX replication."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
STUDY = HERE.parent
REPO = STUDY.parent

# Use local files only, with no Hub requests or package bytecode writes.
os.environ.update(
    HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
    TOKENIZERS_PARALLELISM="false", NODE_DISABLE_COMPILE_CACHE="1",
    PYTHONDONTWRITEBYTECODE="1",
)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def read(path):
    return json.loads(path.read_bytes())


def save(path, obj):
    with path.open("x", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def digest(obj):
    payload = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(payload.encode()).hexdigest()


def data(key):
    result = json.loads(subprocess.check_output(["node", HERE / "dataset.mjs", key]))
    require(digest(result) == read(STUDY / "fingerprints.json")[key],
            f"Unexpected {key} inputs")
    return result


def check_inputs(model):
    # The private experiment's script digests describe the original runner.
    # This refactor checks the identical data, prompts and checkpoint metadata.
    lock = read(STUDY / "fingerprints.json")
    experiment = sha(STUDY / "fingerprints.json")
    require(experiment == read(STUDY / "fit.json")["experiment"], "Changed input manifest")
    for name in ("astra.json", "fresh-a.json", "fresh-b.json", "plan.json"):
        require(sha(STUDY / name) == lock[name], f"Changed file: {name}")
    info = data("info")
    train, valid = data("dev")
    require(len(train) == info["training"] == 418 and len(valid) == info["validation"] == 140,
            "Unexpected development split")
    require(len(data("infer")) == info["test"] == 280, "Unexpected test size")
    print("Verified 418 training, 140 validation and 280 paired test prompts.", flush=True)
    if model is None:
        return experiment
    require(model.is_dir(), "Expected a local checkpoint directory")
    for name in ("config.json", "model.safetensors.index.json", "tokenizer.json", "chat_template.jinja"):
        require(sha(model / name) == lock[name], f"Unexpected checkpoint file: {name}")
    shards = set(read(model / "model.safetensors.index.json")["weight_map"].values())
    require(shards == {f"model-{i:05d}-of-00007.safetensors" for i in range(1, 8)},
            "Unexpected shard names")
    require(all((model / name).is_file() for name in shards), "Missing checkpoint shard")
    print("Checked checkpoint metadata and presence of seven shards.", flush=True)
    return experiment


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate inputs without importing MLX")
    parser.add_argument("--model", type=Path, help="Local Qwen4-35B-A3B-4bit checkpoint")
    parser.add_argument("--out", type=Path, help="New run directory outside the checkout")
    args = parser.parse_args()
    if args.check and args.out:
        parser.error("--check does not create outputs")
    if not args.check and (not args.model or not args.out):
        parser.error("Pass --check or both --model and --out")
    model = args.model.expanduser().resolve() if args.model else None
    lock = check_inputs(model)
    if args.check:
        return
    out = args.out.expanduser().resolve()
    require(not out.is_relative_to(REPO) and not out.is_relative_to(model),
            "Choose a run directory outside the checkout and model")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    sources = {name: sha(HERE / name) for name in ("dataset.mjs", "run.py", "worker.py")}
    save(out / "replication.json", {"experiment": lock, "sources": sources})

    # Separate processes release MLX allocations between stages.
    for stage in ("features", "train", "infer"):
        subprocess.run([sys.executable, "-B", "-u", HERE / "worker.py", stage, model, out],
                       check=True)
    subprocess.run(["node", STUDY / "replay.mjs", "--run", out], check=True)


if __name__ == "__main__":
    main()
