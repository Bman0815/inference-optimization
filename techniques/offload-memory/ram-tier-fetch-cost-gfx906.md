---
id: ram-tier-fetch-cost-gfx906
name: RAM-tier fetch cost on gfx906 (host-computed misses, per-token round trips, RAM-disk pack)
category: offload-memory
secondary_categories:
  - moe
  - cpu-kernels
  - methodology
summary: Price what a host RAM tier actually costs when the host computes the missed experts
  instead of copying them - on 3x MI50 a tensor-parallel decode needs 6.02 RAM fetches per token
  (about 5.2 ms at 0.86 ms each), a miss costs 0.155 ms at 2.046 MB (13.2 GB/s effective) and the
  CPU lane is not overlapped (0.038 ms pool window against 0.514 ms of work per layer); removing
  the disk path entirely made the run bit-identical and 0.31 ms faster, which is inside the block
  spread, so the tier's cost is the per-token round trips, not the bytes and not the disk.
hardware:
  - 3x AMD Instinct MI50 (gfx906, wave64, 32 GB VRAM)
  - host with 256 GB RAM, 20 physical cores, a RAM disk for the active pack
  - PCIe host-to-device copies, no peer-to-peer (12.7 GB/s measured)
hardware_features:
  - host AVX2/AVX512 compute for cold experts
  - pinned host arena as the expert tier
  - PCIe round trip per host handshake
  - 4 MiB L2 per card
model_features:
  - MoE with 288 routed experts per layer and top-8 routing
  - 45 layers, 8.98 MB expert blob (IQ2_S)
  - expert residency is chosen by routing frequency, without eviction
models:
  - GLM-5.3-Flash (IQ2_S tier)
bottleneck: host RAM
related:
  - predictive-expert-prefetch
  - dram-contention-ceiling-host-expert-streaming
  - tiered-expert-placement-vram-ram-nvme
  - cpu-gpu-split-of-ram-resident-experts
  - pcie-streaming-of-missed-experts-to-gpu
  - expert-deferral-one-layer-late
  - hugepage-pinned-host-arena
projects:
  - project: other:project-maya
    status: default
    date: 2026-12-07
    result: "Tensor-parallel decode 6.02 RAM fetches per token at 98.11% VRAM hit, about 5.2 ms
      per token at 0.86 ms per fetch; the layer-split production path needs 0.07 fetches per token
      with 10,286 VRAM slots across its three stages and 2,544 slots in the RAM tier"
  - project: other:project-maya
    status: rejected
    date: 2026-12-09
    result: "Disk path switched off (every non-VRAM expert in a pinned slot, evictions off) removed
      about 333 reads per card over 3136 tokens and changed no bit (md5 9809bf89 on both arms), but
      moved the token only 37.10 -> 36.79 ms (0.31 ms), inside the block spread of that counter;
      the mode also pins 672 extra slots per card for no gain"
  - project: other:project-maya
    status: rejected
    date: 2026-12-10
    result: "Raising the RAM tier from 25 to 40 GB changed nothing - the fetch counts were
      integer-identical (9.01 / 5.01 / 4.16 / 3.34 / 5.53 per token) and the texts byte-identical,
      because the fetch count comes from the VRAM pool, not from the RAM tier"
  - project: other:project-maya
    status: rejected
    date: 2026-12-10
    result: "Shrinking VRAM from 96 to 70 GB costs 1.98 ms per token (6.1%) and drops the hit rate
      from 98.07% to 92.3%; at 60 GB the tier needs 2.40 fetches per token, 2.06 ms of fetch time"
  - project: other:project-maya
    status: experimental
    date: 2026-12-10
    result: "A 30 GB pool (8,935 slots) needs 11.12 fetches per token and 10.85 ms of fetch plus
      collective wait, 38% of the GPU stream; a 28 GB pool (8,208 slots) needs 13.77 fetches and
      21.72 ms, 55% of the stream - the hit rate at those sizes was not measured"
lineage:
  origin: The RAM tier, the frequency-based placement and the PCIe arm are the upstream engine's
    design; this project measured what they cost on gfx906 and where the price actually sits. The
    tier curve, the RAM-disk run, the disk-off arm and the per-fetch decomposition are this
    project's own experiments.
  credit:
    - Bman0815 (@Bman0815, Project Maya MI50 measurements)
    - DeepSeek V4.1 Flash (1017), entry drafting from measured data
  confidence: high
  source_urls:
    - https://github.com/mw00/project-maya
---

## What it does

An offloaded MoE engine keeps cold experts in host RAM. There are two ways to use them - copy the
weights over PCIe and compute on the card, or compute on the host and copy back only the result. On
gfx906 this engine does the second: a miss is a job for the CPU pool (AVX2/AVX512, one worker per
physical core plus a host thread), and only about 100 KB of result goes up per layer.

That choice makes the cost structure unusual. A miss is not a copy whose price follows the bytes;
it is a host round trip whose price follows the number of handshakes per token. The measurements
below price it - 6.02 fetches per token (about 5.2 ms) in the tensor-parallel layout, 0.07 in the
layer-split production layout, 0.155 ms for a 2.046 MB miss (13.2 GB/s effective) and 1.71 ms for a
22.6 MB miss - and then show the negative results. Removing the disk path entirely changed no bit
and bought 0.31 ms, inside the block spread. Raising the RAM tier from 25 to 40 GB changed neither
the fetch count nor a single byte of text. Shrinking VRAM from 96 to 70 GB cost 1.98 ms.

## How it works

### What a miss costs

```
one miss, 2.046 MB        0.155 ms     -> 13.2 GB/s effective
one miss, 22.6 MB         1.71 ms      -> scales with bytes at the same rate
six misses per token      6.02 x 0.86 = 5.2 ms at the tensor-parallel anchor
                            0.07 per token in the layer split
```

The 13.2 GB/s is not a link rate. It is the rate at which the host serves a miss: read the expert,
dequantise, run the rows, write the 100 KB result, hand it back. The link (12.7 GB/s measured) is
busy for only part of that, and the copy kernel alone is faster than the whole miss - 2.24 MB in
0.391 ms (6.6 GB/s) for the copy kernel, 0.341 ms for a plain asynchronous copy of the same size.

The tier is also not overlapped. The pool window measured **0.038 ms against 0.514 ms of CPU work
per layer**, so a miss's compute is fully exposed; anything that adds misses adds their full service
time. That is the number to use for a budget, not the byte count.

### The per-token price is round trips, not bytes

Three tier sizes, same binary, five rounds each, fetch count and phase time from the engine's own
counters:

```
VRAM 30 GB, 8,935 slots   11.12 fetches/token   10.85 ms fetch + collective wait   38% of the stream
VRAM 28 GB, 8,208 slots   13.77 fetches/token   21.72 ms                          55% of the stream
production-like, 9,664     5.41 fetches/token    7.07 ms                          29% of the stream
```

The price per additional fetch inside one process was **0.80 / 0.84 / 1.98 ms** (three arms), while
a two-term fit over the first arm leaves a base price of about **2.7 ms per token** that is not
fetch work at all - 45 host handshakes at roughly 60 us each, one per MoE layer. That base price is
why the tier is expensive even when it is barely used: the round trip exists whether the fetch is
2 MB or 20 MB.

The PCIe arm is a minority path. It is taken for **0.55 of native-pack misses and 0.2 of Q2_0
misses**; the rest go to the CPU pool. The crossover condition for that arm (a link fast enough to
beat the CPU) was not measured; the 12.7 GB/s link on this box is below it.

### Variant A - the RAM-disk pack and the disk-off arm (rejected)

The active pack is served from a RAM disk, so the file path is already cheap. To test whether the
remaining disk evictions cost anything, one arm put every non-VRAM expert into a pinned slot and
switched evictions off:

```
                      ms/token   disk reads (never / VRAM / RAM), per card
tier with disk        37.10      0/197/136   0/196/142   0/196/156
tier, disk off        36.79      0/0/0       0/0/0       0/0/0
```

About 333 reads per card over 3136 tokens were removed, and the logit dumps were **bit-identical**
(md5 9809bf89 in both arms). The time moved 0.31 ms, which is inside the block-to-block spread of
that counter (36.34 to 39.00 ms between neighbouring 64-token blocks). So the disk path costs no
quality and, on a RAM-disk pack, no measurable time. The arm also pins 672 extra slots per card
(cap 2094 -> 2766), which is why it stayed a measurement mode rather than a default.

### Variant B - raising the RAM tier (rejected)

The intuitive knob is the tier size. It is the wrong knob: 25 GB against 40 GB produced
**integer-identical fetch counts** (9.01 / 5.01 / 4.16 / 3.34 / 5.53 per token) and byte-identical
texts in all five rounds, with the phases 0.02 ms apart. The RAM tier chooses the *source* of a
fetch (RAM instead of disk), not its *number*; the number comes from the VRAM pool. Disk reads were
0.04 per token anyway, so there was nothing to save.

### Variant C - shrinking VRAM (rejected as a capacity trick)

A smaller VRAM pool is the knob that does move the fetch count, and it moves it against you:

```
96 GB VRAM   98.07% hit   24.67 ms   (production path with the drafter)
70 GB VRAM   92.30% hit   26.65 ms   +1.98 ms (+6.1%)
60 GB VRAM                2.40 fetches/token = 2.06 ms
```

The 26 GB of capacity therefore costs about 2 ms per token, and at 60 GB the fetch alone is 2.06 ms
before any compute. A tier that fits is a throughput decision, not a free memory saving.

## Why it fits the hardware and the model

gfx906 has 60 compute units and 4 MiB of L2 per card, and the model's expert blob is 8.98 MB - larger
than L2, so every miss is a real trip to host memory. The host has 20 cores and AVX2/AVX512, which
is enough to compute a 2 MB expert in about 0.155 ms, but not enough to overlap 45 of those per
token with the card's work: the CPU lane is a serial partner, not a background stream.

The model makes the tier unavoidable at this size: 45 layers x 288 experts x 8.98 MB is far more
than three 32 GB cards hold, so some experts must live in host RAM. It also makes the tier cheap to
size by frequency, because routing is skewed - a small resident set covers most picks - which is why
the layer-split production path needs only 0.07 fetches per token while the tensor-parallel layout,
which holds all 45 layers per card, needs 6.02.

## Results

| project | variant | conditions | result |
|---|---|---|---|
| maya | tensor-parallel tier cost | 3x MI50, 98.11% hit | 6.02 fetches/token, about 5.2 ms at 0.86 ms each |
| maya | layer-split tier cost | 10,286 VRAM slots across three stages, 2,544 in the RAM tier | 0.07 fetches/token; time not measured |
| maya | one miss | 2.046 MB / 22.6 MB | 0.155 ms (13.2 GB/s effective) / 1.71 ms |
| maya | CPU-lane overlap | per layer | 0.038 ms window against 0.514 ms work - not overlapped |
| maya | disk off, RAM-resident tier | 3136 tokens, 3 cards | 37.10 -> 36.79 ms (0.31 ms), bit-identical md5 9809bf89 |
| maya | RAM tier 25 -> 40 GB | 5 rounds | fetch counts integer-identical, texts byte-identical |
| maya | VRAM 96 -> 70 GB | fixed tier, production path | 24.67 -> 26.65 ms, hit 98.07 -> 92.3%, +1.98 ms |
| maya | VRAM 60 GB | fixed tier | 2.40 fetches/token = 2.06 ms |
| maya | VRAM 30 / 28 GB | 8,935 / 8,208 slots | 11.12 / 13.77 fetches, 10.85 / 21.72 ms, 38% / 55% of the stream; hit rate not measured |
| maya | copy kernel alone | 2.24 MB | 0.391 ms (6.6 GB/s), memcpy 0.341 ms - the copy is not the miss |

## Tradeoffs and pitfalls

- **Do not budget a host tier by bytes.** A 2 MB miss costs 0.155 ms, but a token with 5.4 fetches
  costs 7.07 ms of fetch and collective wait, of which about 2.7 ms is 45 handshakes. The bytes
  explain the slope, not the intercept.
- **The RAM tier is not the fetch knob.** 25 against 40 GB left the fetch counts integer-identical
  and the texts byte-identical. The knob is the VRAM pool; changing the RAM tier only changes where
  a miss is served from.
- **"Disk path off" is not a win.** It is bit-identical and 0.31 ms faster, which is inside the
  counter's block spread, and it pins 672 slots per card. The claim that it is an adopted gain is a
  citation error; the report says no gain.
- **The CPU lane is exposed.** 0.038 ms of pool window against 0.514 ms of work per layer means the
  card waits for the host. Speeding up the CPU kernel helps only if the result arrives before the
  next dependent layer, which it does not at 45 layers per token.
- **A smaller tier is paid every token.** 96 -> 70 GB costs 1.98 ms (6.1%) and 5.8 points of hit
  rate. Capacity planning that counts only VRAM fit will understate the decode cost.
- **The hit rate at very small pools is unmeasured.** The 30 and 28 GB arms report fetch counts and
  wait time, not a hit percentage; do not convert one into the other.

<!-- BEGIN GENERATED REFERENCES -->

## References

- [mw00/project-maya](<https://github.com/mw00/project-maya>)

## Related techniques

- [Predictive expert prefetch (next-layer pregate, next-token pattern tables)](<../moe/predictive-expert-prefetch.md>)
- [Measured DRAM-contention ceiling for RAM-to-GPU expert streaming](<./dram-contention-ceiling-host-expert-streaming.md>)
- [Tiered MoE expert placement across VRAM, host RAM and NVMe](<./tiered-expert-placement-vram-ram-nvme.md>)
- [CPU/GPU split of RAM-resident expert work](<../moe/cpu-gpu-split-of-ram-resident-experts.md>)
- [Streaming CPU-picked experts to the GPU over idle PCIe time](<./pcie-streaming-of-missed-experts-to-gpu.md>)
- [Expert deferral: low-ranked CPU experts added one layer late](<../moe/expert-deferral-one-layer-late.md>)
- [Hugepage-backed pinned host arena for full-speed H2D DMA](<./hugepage-pinned-host-arena.md>)

<!-- END GENERATED REFERENCES -->
