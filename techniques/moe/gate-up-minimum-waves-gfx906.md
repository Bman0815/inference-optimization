---
id: gate-up-minimum-waves-gfx906
name: Fixed resident wave count on the gate/up expert kernel (MINWAVES, register cap to two blocks per CU)
category: moe
secondary_categories:
  - low-level-gpu
  - gemm-gemv
summary: Pin how many blocks of the gate/up expert kernel stay resident per compute unit instead of
  letting register allocation decide, so a latency-bound kernel keeps enough rows in flight; on
  gfx906 the form that won was a register cap from 128 to 61 VGPR (one to two blocks per CU), which
  measured -3.10% at the AR pillar and stayed bit-exact, but the literal MINWAVES=4 instantiation
  lost 1.78% at the same pillar and every occupancy hypothesis (more waves -31.6%, an LDS sign
  table -2.9%, more blocks +7%) measured negative because the kernel waits on a dependency chain,
  not on occupancy.
hardware:
  - 3x AMD Instinct MI50 (gfx906, wave64, 32 GB VRAM)
  - host with 256 GB RAM and a RAM disk for the active pack
  - no peer-to-peer between the cards
hardware_features:
  - wave64 execution model
  - 60 compute units per card, 65536 VGPR per CU (256 KiB), 64 KiB LDS per CU
  - 4 MiB L2 per card
model_features:
  - MoE with 288 routed experts per layer and top-8 routing
  - gate/up expert tensor 2048 x 4096, IQ2_S with 82-byte blocks and 256-value quant groups
  - expert width 2048, of which a card holds 512-768 columns in the tensor-parallel layout
models:
  - GLM-5.3-Flash (IQ2_S tier)
bottleneck: latency
related:
  - launch-bounds-register-cap-occupancy
  - shared-memory-bank-conflict-avoidance
  - littles-law-bytes-in-flight-weight-streaming
  - grid-underfill-more-ctas
  - warp-owned-k-slice-gemv-moe-t1
  - moe-last-wave-tail-splitting
  - pick-list-split-k4-gfx906
projects:
  - project: other:project-maya
    status: default
    date: 2026-12-09
    result: "Spill-free gate/up instantiation, AR pillar under tensor parallel - 27.920 -> 27.056 ms
      per token median (-0.865 ms, -3.10%), all five request positions -0.82 to -0.87 ms, 2/2
      rounds the same sign, text hash identical in 10/10 requests; 128 VGPR / 44 B spill / 13 spills
      -> 61 VGPR / 0 spill, which takes the kernel from one to two blocks per CU"
  - project: other:project-maya
    status: rejected
    date: 2026-12-07
    result: "Literal MINWAVES=4 template arm +1.78% at the tensor-parallel pillar (27.474 -> 27.999
      ms, 6/6 worse) and -1.46% on the layer split (31.790 -> 31.324 ms, 4/4 better); the arm
      carried 336 B of spill from the dead shared-expert branch, so the declared wave count did not
      reach the kernel it was meant to help"
  - project: other:project-maya
    status: rejected
    date: 2026-12-09
    result: "Three occupancy hypotheses measured on the same binary and closed - waves8 (256
      threads, 88 VGPR, 16 waves per CU) -31.6%, the LDS sign table -2.9%, twice the blocks (RB16)
      +7%, all 3/3 rounds the same sign, 15/15 parity bit-identical; no arm won, because wait_global
      is 58 of 80.5 us (72%) and comes from one vmcnt(0) per row group"
  - project: other:project-maya
    status: experimental
    date: 2026-12-09
    result: "Dependency-depth fix (issue the five loads of the next row before the current row's
      vmcnt(0)) is designed and not measured on gate/up; the same mechanism on the down kernel
      measured -5.0%, the expectation here is -5 to -10% (-0.17 to -0.34 ms per token), not measured"
lineage:
  origin: The occupancy lever and the MINWAVES template parameter are this project's own build on
    gfx906; the dead shared-expert branch that dominated the register count was already in the
    upstream engine's kernel, and this project moved it into its own launch and measured the
    register cap. The three-hypothesis sweep is this project's own experiment. The 548 GB/s target
    that motivated the sweep came from a benchmark denominator that this project later corrected.
  credit:
    - Bman0815 (@Bman0815, Project Maya MI50 measurements)
    - DeepSeek V4.1 Flash (1017), entry drafting from measured data
  confidence: high
  source_urls:
    - https://github.com/mw00/project-maya
---

## What it does

The gate/up expert kernel is a 16-warp block (512 threads) that streams quantised expert rows. On
gfx906 its occupancy is decided by one number - the VGPR count - because 512 threads times 128 VGPR
is exactly the 65536-register file of one CU, so a 128-VGPR kernel gets **one** block per CU and a
61-VGPR kernel gets **two**. The technique is to pin that number deliberately: cap the registers so
a fixed number of blocks (and therefore wave slots) stays resident, instead of accepting whatever
the compiler allocates.

The measured form is a register cap reached by moving the cold shared-expert branch out of the
kernel, not by declaring a wave count. It took the kernel from 128 VGPR / 44 B spill / 13 spills to
**61 VGPR / 0 spill / 0**, and the pillar from 27.920 to **27.056 ms per token (-0.865 ms, -3.10%)**,
bit-exact. The literal `MINWAVES=4` arm, which declares four waves per SIMD, **lost 1.78%** at the
same pillar because it carried a 336 B spill from the same dead branch.

The kernel is not short of occupancy. It is short of bytes in flight: 58 of its 80.5 us are
`wait_global`, with one `vmcnt(0)` per row group, so every measure that adds waves or blocks makes
it slower (waves8 -31.6%, twice the blocks +7%, an LDS sign table -2.9%). Fixing the register cap
worked because it removed a spill and a branch, not because it raised the wave count.

## How it works

### The two forms of "fixed wave count"

```
as shipped      128 VGPR, 44 B priv, 13 spills, 3537 instructions
                -> 512 threads x 128 = 65536 VGPR = exactly one block per CU
MINWAVES=4      amdgpu_waves_per_eu(4) caps VGPR at 64; the dead branch still spills 336 B
                -> 2 blocks per CU on paper, but 336 B of scratch per thread
spill-free      61 VGPR, 24 SGPR, 0 priv, 0 spills
                -> 2 blocks per CU, no scratch traffic
```

The declared wave count is an attribute on the kernel; the register cap is a property of the code.
On this kernel the attribute alone did not help, because the branch that inflated the register
count stayed in the binary. Moving the branch into its own launch (`rdna_shared_down_kernel`,
66 VGPR, 0 spill) is what made the cap real. The arithmetic is untouched - the same `dw<22>` body,
the same `rows_dot` order, the shared expert computed row by row through the same helper - so the
text hash is identical in all ten arm requests and the four discard positions.

### Variant A - the spill-free register cap (adopted)

Two rounds, three binaries (production, same tree without the patch, and the arm), five request
positions each, one measurement per process after four discards:

```
production        27.876 / 27.965 ms      fetches 7.23/token   hit 97.68%
same tree, no patch 27.845 ms (round 1)   -0.11%                sha-equal
arm               27.050 / 27.061 ms      -0.826 / -0.904 ms    sha-equal, 10/10
median delta      -0.865 ms (-3.10%)      all five positions -0.82 to -0.87
```

The ranges are discrete: the arm's two runs (27.050, 27.061) sit entirely below production's
(27.876, 27.965). A same-tree control at -0.11% rules out the rebuild as the cause.

The synthetic expectation was -14.9% on the kernel, i.e. -1.25 ms of the 8.4 ms that gate/up costs
per token. Measured is -0.84 ms, about -10% of gate/up. The difference is the price of the split:
the shared expert now runs as its own launch after the routed grid instead of beside it. That tail
is estimated at about 0.4 ms and was not measured as a separate arm.

### Variant B - the literal MINWAVES=4 arm (rejected)

Five arms, six process starts each, one binary per arm, logit gate over 16 positions x 154,880
values:

```
TP3 pillar       27.474 -> 27.999 ms   +0.489 ms (+1.78%), 6/6 worse
layer split      31.790 -> 31.324 ms   -0.465 ms (-1.46%), 4/4 better
```

The sign depends on the width. At full width (layer split, 2048 columns) the cap pays; at
one-third width (tensor parallel, 683 rows per card) the grid is (11 blocks x 288) and the 336 B
spill costs more than the second block returns. The instruction stream explains it: the arm has
4192 instructions and 336 B of scratch against 3537 and 44 B for the shipped kernel, i.e. the
"occupancy" arm bought 655 instructions and 292 B of spill. The spill came from the dead
`ei == k` / `any_row_dot` branch, which switches over 14 quant types and pulls that switch into the
register allocation of the whole kernel, even though one block in 22 takes it.

### Variant C - the three hypotheses (rejected, all three)

With the 548 GB/s claim in hand, three causes were plausible: too few blocks, LDS bank conflicts, too
few waves. All three were built as arms of one binary, three interleaved rounds, five forms each,
parity checked against the baseline:

```
arm              R1 us    R2 us    R3 us    delta (3/3 same sign)
production       79.50    79.28    80.40    control, 200.5-203.4 GB/s
direct_lds       82.58    82.73    82.56    -2.9 / -2.9 / -2.7%
waves8          100.68   100.50   100.52    -31.6 / -31.4 / -31.9%
split_shared    130.36   132.18   132.25    -70.2 / -73.7 / -72.1% (confounded by GLOBAL=true)
```

`direct_lds` is the tuned dispatch that replaces the arithmetic sign expansion with a second LDS
table; if LDS were saturated it would lose heavily, and it loses 2.9%. `waves8` halves the threads
to 256 and doubles the instruction count per row; it loses 31.6%. Twice the blocks (RB16) was
measured separately at **+7%**. All three hypotheses are therefore closed in the same direction:
the machine is not starved of waves, it waits inside each wave.

The ISA shows what it waits on: 793 instructions at 60 VGPR, **8 `s_waitcnt vmcnt(0)`**, four of
them in the unrolled body, i.e. exactly one per row group, plus 20 `lgkmcnt(0)` for the table
lookups. The four rows of a k-iteration are awaited serially, so the kernel has 20 loads in flight
per lane (4 rows x 5 fields), not 80.

### The rate, and the denominator that was wrong

At the tensor-parallel width the kernel reads 16.12 MB per call in 79.5 us = **203 GB/s**, against a
measured 775 GB/s ceiling (26%). At FF 672 it is 181 GB/s; in the full window path the same expert
load runs at 118-142 GB/s (15-18%). The often-quoted "278 -> 548 GB/s" gap came from a benchmark
that divided the whole 8-expert pool's bytes by a k=2 arm's time. Corrected, gate/up is the fastest of the expert kernels, not the slowest; the pick-list split
entry carries the correction in detail.

## Why it fits the hardware and the model

gfx906 has no asynchronous copy engine for weight tiles: the loads are plain global loads into
registers, and the only way to cover their latency is more independent loads per wave. With one
block per CU the kernel has 8 waves and 40 wave slots; with two blocks it has 16. That matters only
if the kernel is occupancy-limited, and this one is not - it is dependency-limited. The fix that
worked removed the spill and the branch, which shortened the dependent chain; the fix that only
declared more waves added spill and lengthened it.

The model supplies the shape: IQ2_S blocks are 82 bytes with a 256-value group, and one gate/up row
is 1312 bytes, so a row is five small scalar loads (two dwords, two bytes, one ushort) from the same
block. Those five loads feed the dp4a chain directly, which is why the wait is per row group and why
the lever is to issue the next row's loads before the current row's wait.

## Results

| project | variant | conditions | result |
|---|---|---|---|
| maya | spill-free register cap | tensor-parallel AR pillar, 200 tokens, T=0, 2 rounds x 5 positions | 27.920 -> 27.056 ms/token (-3.10%), 128 -> 61 VGPR, 1 -> 2 blocks/CU, bit-exact 10/10 |
| maya | same-tree control | same binary set, no patch | 27.845 ms, -0.11% - the gain is the patch, not the rebuild |
| maya | literal MINWAVES=4 | tensor-parallel pillar, 6 starts | 27.474 -> 27.999 ms (+1.78%), 6/6 worse, 336 B spill |
| maya | literal MINWAVES=4 | layer split, full width, 4 rounds | 31.790 -> 31.324 ms (-1.46%), 4/4 better |
| maya | waves8 (256 threads, 88 VGPR, 16 waves/CU) | synthetic, 3 interleaved rounds | 100.68 / 100.50 / 100.52 us against 79.5 - 31.6% slower |
| maya | LDS sign table (direct_lds) | same | 82.58 / 82.73 / 82.56 us - 2.9% slower |
| maya | twice the blocks (RB16) | same | +7% slower |
| maya | production rate | FF 768, 16.12 MB per call | 203 GB/s = 26% of the 775 GB/s ceiling; wait_global 58 of 80.5 us (72%) |
| maya | dependency-depth lookahead | designed, not measured on gate/up | expected -5 to -10%; the down kernel measured -5.0% |

## Tradeoffs and pitfalls

- **A declared wave count is not a register cap.** `MINWAVES=4` cost 336 B of spill because the dead
  branch stayed in the kernel; the same idea without the branch won 3.10%. Check the spill and the
  instruction count before believing an occupancy attribute.
- **The sign depends on the width.** The same arm won 1.46% at 2048 columns and lost 1.78% at 683
  rows per card. A kernel tuned at full width is not tuned at one-third width - the grid shrinks to
  11 x 288 blocks and the spill dominates.
- **Occupancy is the wrong first hypothesis on this kernel.** Three occupancy arms all lost
  (waves -31.6%, blocks +7%, LDS -2.9%); the wait is one `vmcnt(0)` per row group. Measure where the
  wait is before adding waves.
- **The 548 GB/s target was a denominator artefact.** It divided the 8-expert pool's bytes by a k=2
  arm's time. On bytes actually read the kernel is at 203 GB/s, the fastest of the expert kernels.
  A wrong denominator can keep a whole search direction alive for days.
- **Text hashes are weak evidence.** The bit claim here rests on ten identical text hashes and a
  stable placement state; a raw logit dump is stronger. The logit gate was not available in the
  served path for this arm.
- **The tail is part of the trade.** The split moves the shared expert into its own launch after the
  routed grid. The measured gain is 10% of gate/up, not the 14.9% the kernel alone promised; the
  missing ~0.4 ms is the serial tail, estimated rather than measured.

<!-- BEGIN GENERATED REFERENCES -->

## References

- [mw00/project-maya](<https://github.com/mw00/project-maya>)

## Related techniques

- [Register caps and smaller per-warp work to raise occupancy class](<../low-level-gpu/launch-bounds-register-cap-occupancy.md>)
- [Shared-memory bank-conflict removal by padding or per-bank replication](<../low-level-gpu/shared-memory-bank-conflict-avoidance.md>)
- [Little's-law bytes-in-flight sizing for HBM weight streaming](<../low-level-gpu/littles-law-bytes-in-flight-weight-streaming.md>)
- [Fix grid underfill so small kernels cover every SM](<../low-level-gpu/grid-underfill-more-ctas.md>)
- [Warp-owned K-slice GEMV MoE at one token (lee101 g1 / gk paths)](<./warp-owned-k-slice-gemv-moe-t1.md>)
- [Last-wave tail splitting for MoE work items](<./moe-last-wave-tail-splitting.md>)
- [Two row slots per expert on the MoE down projection (half the grid, half the table chains)](<../low-level-gpu/pick-list-split-k4-gfx906.md>)

<!-- END GENERATED REFERENCES -->
