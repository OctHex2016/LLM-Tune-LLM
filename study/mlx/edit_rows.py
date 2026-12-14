"""Post-hoc, two-token weight edit on a copy in RAM. No training or model writes."""
import argparse
import json
import math
from pathlib import Path
import struct

from run import check_inputs, data, require


def dot(a, b):
    return math.fsum(x*y for x, y in zip(a, b, strict=True))


def edit(weather, defer, h, target=1.0):
    """Set one known vector's score margin using a symmetric rank-one edit."""
    norm2 = dot(h, h)
    require(math.isfinite(norm2) and norm2 > 0, "Expected a nonzero hidden state")
    gap = dot(weather, h) - dot(defer, h)
    step = (target - gap) / (2*norm2)
    return ([w + step*x for w,x in zip(weather,h,strict=True)],
            [w - step*x for w,x in zip(defer,h,strict=True)])


def read_row(path, key, dtype, shape, row, lock=None):
    # Little-endian Safetensors. Only the requested row is read.
    with path.open('rb') as f:
        length, = struct.unpack('<Q',f.read(8))
        require(0 < length <= 16*1024*1024, "Invalid header size")
        tensors = json.loads(f.read(length))
        if lock is not None:
            require(tensors['__metadata__']['lock']==lock, 'Incorrect feature set')
        tensor = tensors[key]
        require(tensor['dtype']==dtype and tensor['shape']==shape, 'Unexpected tensor: '+key)
        begin, end = tensor['data_offsets']
        fmt = {'F32':'f','U32':'I','BF16':'H','I32':'i'}[dtype]
        count = shape[-1]
        size = count * struct.calcsize('<'+fmt)
        require(0 <= row < math.prod(shape[:-1]) and 0 <= begin and
                end-begin == math.prod(shape[:-1])*size, 'Invalid row or offsets')
        f.seek(8+length+begin+row*size)
        values = struct.unpack('<'+str(count)+fmt, f.read(size))
        if dtype=='BF16':
            return [struct.unpack('<f',struct.pack('<I',n<<16))[0] for n in values]
        return values


def unpack(model, token):
    shard = model/'model-00007-of-00007.safetensors'
    packed = read_row(shard,'lm_head.weight','U32',[248320,256],token)
    scales = read_row(shard,'lm_head.scales','BF16',[248320,32],token)
    offsets = read_row(shard,'lm_head.biases','BF16',[248320,32],token)
    return [scales[j//64]*((packed[j//8] >> (4*(j%8))) & 15) + offsets[j//64]
            for j in range(2048)]


def show(row1, row2, h):
    changed = edit(row1, row2, h)
    for name, (w,d) in [('before',(row1,row2)),('after',changed)]:
        a,b = dot(w,h),dot(d,h)
        print(f'{name:6s}  weather={a:.5f}  defer={b:.5f}  margin={a-b:+.5f}')
    require(math.isclose(a-b,1.0,abs_tol=1e-8),'Unexpected margin')
    print('Two rows only. The target margin is imposed, not an accuracy measurement.')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--toy', action='store_true', help='A 2 by 2 example with no dependencies')
    p.add_argument('--model',type=Path,help='Local model directory used for the study')
    p.add_argument('--features',type=Path,help='dev-features.safetensors from run.py')
    args=p.parse_args()
    if args.toy:
        if args.model or args.features:
            p.error('Use --toy alone')
        print('Illustration only, no Qwen4 data')
        return show([0.25,0.75],[1.0,0.0],[2.0,1.0])
    if not args.model or not args.features:
        p.error('Provide --model and --features, or use --toy')
    model=args.model.expanduser()
    features=args.features.expanduser()
    lock=check_inputs(model)
    prompt,gold=data('dev')[1][41]
    require('西貢' in prompt[1]['content'] and gold=='weather','Changed validation item')
    sizes = read_row(features, 'sizes','I32',[558],0,lock)
    require(sum(sizes[:418])==925 and sum(sizes)==1235, 'Bad token counts')
    start = sum(sizes[:418+41])
    state = read_row(features,'X','F32',[1235,2048],start,lock)
    # Exact tokenizer checked by check_inputs. Both labels are single tokens.
    weather, defer = 14764, 60003
    require(read_row(features,'y','I32',[1235],0,lock)[start]==weather,'Wrong target token')
    print('Development / validation item 42, first token only')
    print(prompt[1]['content'])
    show(unpack(model,weather),unpack(model,defer),state)


if __name__=='__main__':
    main()
