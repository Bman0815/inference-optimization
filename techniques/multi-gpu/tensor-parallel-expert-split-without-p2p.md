---
id: tensor-parallel-expert-split-without-p2p
name: Tensor-parallel expert split across three GPUs without peer-to-peer (TP3, width-split experts)
category: multi-gpu
secondary_categories:
  - moe
  - speculative
  - methodology
summary: Keep all 45 layers on every card and split each layer's expert width 3/3/2 (768/768/512
  of 2048), so a token crosses the host mailbox 90 times per window instead of passing a residual
  between stages; the pure decode path measured 27.474 ms per token (6 process starts, bit-exact
  6/6) and 20.86 ms after the refill was switched off, but every drafter variant built on top of it
  lost - 33.95 and 31.47 ms per token against 20.86, a 3.40-row window instead of 1.78, and a head
  split that saved 0.86 ms per round while costing 14.1% acceptance.
hardware:
  - 3x AMD Instinct MI50 (gfx906, wave64, 32 GB VRAM)
  - host with 256 GB RAM and a RAM disk for the active pack
  - PCIe host-to-device copies, no peer-to-peer
hardware_features:
  - wave64 execution model
  - no peer-to-peer path, every cross-device exchange goes through host memory
  - 60 compute units per card, 4 MiB L2 per card
model_features:
  - MoE with 288 routed experts per layer and top-8 routing
  - 45 layers, expert FFN width 2048 (IQ2_S)
  - 321B total parameters with a small active set per token
models:
  - GLM-5.3-Flash (IQ2_S tier)
bottleneck: latency
related:
  - tensor-parallel-tp2-over-pcie
  - expert-tensor-parallelism
  - moe-expert-split-across-gpus
  - pipeline-parallel-layer-split
  - fused-sharded-draft-head-topk
  - deterministic-fixed-order-reductions
projects:
  - project: other:project-maya
    status: opt-in
    date: 2026-12-07
    result: "TP3 AR anchor 27.474 ms per token against 31.779 for the 15/15/15 layer split, 6
      process starts per arm, 0.39% spread, bit-exact 6/6 (30/30 logit gate, md5 be5cfa4e over 16
      decode positions x 154,880 logits)"
  - project: other:project-maya
    status: default
    date: 2026-12-10
    result: "Refill off under TP3 (promotion budget 0 when tensor parallel is on) 26.873 -> 21.667
      ms per token, -5.206 ms and -19.4%, 3/3 rounds, byte-identical text; the same arm measured
      20.86 ms in a later session, while the 27.474 anchor itself ran at 98.11% VRAM hit and 6.02
      RAM fetches per token"
  - project: other:project-maya
    status: rejected
    date: 2026-12-10
    result: "Drafter in the TP3 window 33.95 ms per token (31.47 with the VRAM reserve off) against
      20.86 on the AR path - 89.6% of the round is the window, 31% of its rows are discarded, and
      even 100% acceptance gives 21.65 ms because a round of 74.90 ms yields only 3.46 rows"
  - project: other:project-maya
    status: rejected
    date: 2026-12-10
    result: "Draft head split over three ranks -0.86 ms per draft round (-12.1%) but acceptance
      -14.1% and token time +4.1%, because each rank's GEMV reduces differently at a different
      n_out; the engine also failed with HTTP 400 after the first request in 2/2 windows"
  - project: other:project-maya
    status: rejected
    date: 2026-12-10
    result: "Draft phase on the idle members -1.44 to -1.67 ms per draft round (head 3.91 -> 2.38
      ms) but the trunk went non-finite after 2 tokens in 3/3 runs"
  - project: other:project-maya
    status: rejected
    date: 2026-12-10
    result: "Staggering the TP3 window, copied from the layer-split path, cost +22.95 ms per round
      (+9.4 ms per token) as a second pass; the split path's overlap partner is the CPU-lane
      answer, which TP3 does not have"
lineage:
  origin: The tensor-parallel layout is this project's own build on three MI50s, but the split axis
    is not - the upstream engine already gives every member all 45 layers and a slice of each
    expert's FFN width, and its tensor-parallel source says "no drafting yet", so the upstream never
    wired a drafter under this layout. This project opened that lock and then measured what each
    part costs. The drafter is the upstream DFlash2 block-diffusion head.
  credit:
    - Bman0815 (@Bman0815, Project Maya MI50 measurements)
    - DeepSeek V4.1 Flash (1017), entry drafting from measured data
  confidence: high
  source_urls:
    - https://github.com/mw00/project-maya
---

## What it does

There are two ways to put one MoE forward across three cards without a peer-to-peer link. The
layer split gives each card a contiguous block of layers and passes the residual stream at the two
boundaries. The tensor-parallel expert split does the opposite: every card keeps **all 45 layers**
and takes a slice of every layer's expert width - 768/768/512 of 2048, because 2048 divides into
eight 256-wide units and those units do not split evenly by three. A token is then computed by all
three cards at once, and the partial sums meet in 90 host-mailbox collectives per window (two per
layer: the mixer's and the FFN's).

TP3 is the faster layout on the pure decode path. It measured **27.474 ms per token** over six
process starts against 31.779 ms for a 15/15/15 layer split, with a 0.39% spread and bit-exact
logits in 6/6 starts. Switching the expert refill off under TP3 took another **5.206 ms**, to
21.667 ms in that session (20.86 ms in a later one, -19.4% with byte-identical text).

Everything built on top of that layout then lost. A drafter in the TP3 window cost 33.95 ms per
token, a sharded draft head saved 0.86 ms per round and paid 14.1% acceptance, a draft phase on the
idle members killed the trunk after two tokens, and the layer-split window's staggering, transplanted
onto TP3, cost 22.95 ms per round. The layout is sound; the window and the drafter are not.

## How it works

### The layout and its price

`tp_plan` splits heads, the dense FFN width and the routed experts' FFN width. For the experts it
counts eight 256-wide units per layer and distributes them 3/3/2, so the wall card holds 768 of
2048 columns (37.5%) and the narrow card 512 (25%). Every card holds the full 45-layer stack, so
there is no stage handoff and no idle card at batch 1 - but every layer now ends in a collective.

The collective is a rendezvous in host memory: publish, flag, pull, and a sum in rank order. It was
measured at 11.3 us per handshake, so 90 of them are about **1.0 ms per token**; the whole
`tp_ar_mix` block measured **2.75-3.30 ms of a 74 ms window (3.8-4.4%)**. The link is therefore not
what makes TP3 expensive. The expense is that the whole 45-layer weight pass is paid once per
window, and a window only carries a few rows.

### Variant A - the AR path (adopted as the TP3 reference)

Six process starts per arm, one fixed prompt, 200 answer tokens at temperature 0, only the first
measurement after four discards. The arms differed only in `MAYA_GLM_TP`; the same binary ran both.

```
layer split 15/15/15   31.779 ms/token   (31.606-31.832, 0.71% spread)
TP3                    27.474 ms/token   (27.441-27.549, 0.39% spread)
paired A0 - A1         +4.297 ms, 6/6      -> TP3 is 13.5% faster
logit gate             16 positions x 154,880 logits, md5 be5cfa4e, byte-equal in all four arms
```

The bit gate matters here because text hashes are not stable at temperature 0 on this engine. The
gate is the raw logit dump, not the answer text.

### Variant B - refill off under TP3 (adopted, source default)

TP3 needs the RAM tier to start at all (all 288 experts per card do not fit in 32 GB), and the
promotion budget was refilling VRAM from that tier. Setting the budget to 0 when tensor parallel is
on changed the fetches from 7.23 to 5.53 per token and the time from **26.873 to 21.667 ms** -
-5.206 ms, -19.4%, 3/3 rounds, discrete ranges, identical text. The stream axis was dead under the
same guard (stream on and off differed by 0.016 ms), so the only live parameter was the promotion.
The switch is a source default for the TP path only; the layer split got 1.96 ms slower with it, so
it is not a global default.

The same arm later measured 20.86 ms in a three-measurement session, which is the number this entry
uses for the AR reference; the 21.667 is the three-round paired value from its own session. The
difference is the process draw, not a configuration.

### Variant C - the drafter in the TP3 window (rejected)

The window is `window_tp`, and under TP3 it is always the batched path: `pipe` is false by
construction (`split_next_ == nullptr`) and the staggering flag is hard false. Three or four rows
therefore run **one after another inside one layer pass**, with no overlap and no cancel after the
first failed draft.

```
draft            7.26 ms   9.8% of the round
verify window   66.21 ms  89.6%
commit + inject  0.31 ms   0.4%
round           73.78 ms   for 2.45 drafts / 1.34 accepted -> 2.34 tokens
```

The derived row price is 66.21 / 3.46 = 19.39 ms, only 7% below a full AR token (20.86). The
measured fit over T=2/3/4 is better than that - **21.83 ms fixed + 12.44 ms per row** in one
session, 28.43 + 10.68 in another - so the row itself is already under the 14 ms target. It does not
help. The gap to AR sits in the fixed share (21.8-28.4 ms per window, the weights of all 45 layers)
and in the token count per round (2.45-2.74). Break-even needs 2.59 accepted drafts out of 2.46
available; even at 100% acceptance the round costs 74.90 / 3.46 = **21.65 ms against 20.86 AR**, so
this arm cannot win with this row price, whatever the drafter or the cap does.

The three exclusions were measured, not argued. A larger VRAM pool (759 more slots per card,
fetches 9.21 -> 8.51 per token) left the window at 67.07 against 66.21 ms (+1.3%). The draft cap
(SPEC 2/3/4 = 33.07 / 33.02 / 35.29 ms per token) is flat. The collectives are 2.75-3.30 ms. None
of them is the brake.

### Variant D - the draft head split over three ranks (rejected)

The head is the largest single matvec of the draft (520.4 MB Q6_K, 3.91 ms on one card), so it was
sharded by vocabulary rows. Mechanically it works: head time fell to 2.24-2.47 ms, **-0.86 ms per
round (-12.1%)**, and a host-side check of the 64 top-k slices over three unaligned blocks was
value- and index-identical in 200 runs.

It still lost. Acceptance fell from 1.410 to 1.211 tokens per round (**-14.1%**) and the token got
**4.1% slower**, because the member GEMV runs at a different `n_out` and therefore reduces in a
different order - the drafts are not bit-equal. The engine also poisoned itself at the request
boundary: the second and third request returned HTTP 400 with 170 failed launches in 2/2 windows.
The byte share that motivated the split (head 44.2% of the draft's bytes) is not the time share
(the head is 12.1% of the round), which is the same "bytes are not time" lesson as the kernel work.

### Variant E - the draft on the idle members (rejected)

Running the draft phase on members 1 and 2 while member 0 runs the trunk is the obvious use of the
idle cards. The atomic gain was real: **-1.44 to -1.67 ms per draft round**, head 3.91 -> 2.38 ms.
The arm then produced `non-finite` numbers in the trunk after two tokens in **3/3** runs, while the
production binary answered normally in the same window. An arm that kills the engine is not a
candidate; the gain stays an upper bound, not a result.

### Variant F - staggering the window (rejected)

The layer-split window overlaps the CPU-lane answer of one group with the attention and router of
the other, and cancels queued rows after a failed draft. Under TP3 neither exists: there is no CPU
lane to overlap, and all rows of a window sit in the same layer pass, so there is nothing to cancel.
Staggering would mean one collective set per row (T x 90 instead of 90), i.e. a second model pass.
Measured as a second pass it cost **+22.95 ms per round (+9.4 ms per token)**; the cheapest form
(anchor row in the token path plus a three-row verify) still needs the draft of the next round to be
fully hidden to reach -0.94 ms per token, and the production fit turns that into a net loss.

## Why it fits the hardware and the model

The model is 321B parameters and does not fit on one 32 GB card, so some split is forced. On a link
without peer-to-peer every exchange is host-staged, which favours the layout with the fewest
crossings per token. TP3 has no stage handoff at all - it pays 90 small collectives instead, and
those are only 3.8-4.4% of the window. That is why TP3 wins the AR path: it keeps all three cards
busy on every layer and never waits for a stage to finish.

The same property is why it loses the speculative path. A layer-split window can overlap its
verification with the CPU-lane answer and cancel queued rows; a TP3 window has all rows in one pass
over all 45 layers, so a row costs the full weight pass and a discarded row is pure loss. The MoE
routing makes this worse: at T=3 the union of selected experts is real (71.4%, 27-29% fewer bytes at
T=4), but the path runs at 118-142 GB/s against a 775 GB/s ceiling (15-18% utilisation), so fewer
bytes buy nothing - the fixed per-layer work and the row dependencies are the cost.

## Results

| project | variant | conditions | result |
|---|---|---|---|
| maya | TP3, AR path | 3x MI50, all 45 layers per card, 200 tokens, T=0, 6 process starts | 27.474 ms/token, 0.39% spread, bit-exact 6/6 |
| maya | layer split 15/15/15, AR | same binary and prompt, 6 starts | 31.779 ms/token, 0.71% spread - TP3 is 13.5% faster |
| maya | refill off under TP3 | 3 paired rounds, 4 discards + 1 measurement | 26.873 -> 21.667 ms/token (-5.206 ms, -19.4%), identical text |
| maya | TP3 AR, later session | 3 measurements | 20.86 ms/token, 4.49 RAM fetches/token |
| maya | drafter in the TP3 window | DFlash2, 8 draft rows, T=3-4 | 33.95 ms/token (31.47 with reserve off) against 20.86 AR; 89.6% window, 31% discarded |
| maya | window at 100% acceptance | arithmetic on the measured round | 74.90 / 3.46 = 21.65 ms/token - still above AR |
| maya | draft head split, 3 ranks | 520.4 MB Q6_K head, 3 unaligned slices | -0.86 ms/round (-12.1%), acceptance -14.1%, token +4.1%, HTTP 400 in 2/2 |
| maya | draft on idle members | 5-layer draft, 8 rows | -1.44 to -1.67 ms/round, trunk non-finite after 2 tokens in 3/3 |
| maya | staggered TP3 window | measured as a second pass | +22.95 ms/round (+9.4 ms/token) |
| maya | collectives | 90 per window, 11.3 us handshake | 2.75-3.30 ms per window = 3.8-4.4% |

## Tradeoffs and pitfalls

- **A failure of the compound is not a failure of each part.** The head split really did save
  0.86 ms, the idle-member draft really did save 1.44-1.67 ms, and the refill switch really did save
  5.2 ms. Only the last one survives the whole path. Count the brakes, not the attempts - three
  measured part-wins added up to a slower arm.
- **The derived row price is not the row price.** 19.39 ms came from round/token; the fitted marginal
  row is 10.7-12.4 ms. Using the derived number makes the window look hopeless for the wrong reason,
  and using the fitted number makes it look promising for the wrong reason. The arm loses because of
  the fixed 45-layer pass and the 2.45-2.74 tokens per round, not because a row is expensive.
- **The link is not the brake.** 90 collectives cost 2.75-3.30 ms, and the whole RAM fetch costs
  about the same. Measured exclusions, not estimates: more VRAM slots (+1.3% window), draft cap
  (flat), collectives (4%).
- **A larger pool does not rescue a window.** 759 more slots per card moved fetches from 9.21 to
  8.51 per token and the window by 1.3%. The window is GPU time in the layer pass, not waiting on
  the mailbox.
- **The upstream never wired a drafter here.** The tensor-parallel source says "no drafting yet"; the
  drafter is a model of its own on member 0 and its drafts are verified by the T-row window with one
  head and one decision on that member. Building a drafter for this layout is a construction, not a
  repair, and the head split is not the lever (0.86 ms of a 12.5 ms round).
- **Text hashes are not a bit gate at temperature 0.** The same arm produced different answer texts
  in different processes; only the raw logit dump is stable enough to call a change bit-exact.
- **Acceptance is not a tunable.** The cap sweep is flat because the round is dominated by a fixed
  row price; a better cap cannot create rows that the drafter did not propose.

<!-- BEGIN GENERATED REFERENCES -->

## References

- [mw00/project-maya](<https://github.com/mw00/project-maya>)

## Related techniques

- [Tensor parallel TP=2 over PCIe without P2P (viable for a dense 27B, rejected for small-active MoE and for MLA q/o splits on x4)](<./tensor-parallel-tp2-over-pcie.md>)
- [Expert tensor parallelism instead of expert parallelism](<./expert-tensor-parallelism.md>)
- [Expert-split MoE across GPUs with routing-frequency balance and disjoint expert caches](<../moe/moe-expert-split-across-gpus.md>)
- [Pipeline-parallel layer split across GPUs (PP2, contiguous layer blocks)](<./pipeline-parallel-layer-split.md>)
- [Fused and vocab-sharded draft-head argmax/top-k reduction](<../speculative/fused-sharded-draft-head-topk.md>)
- [Deterministic fixed-order reductions instead of float atomics](<../numerics/deterministic-fixed-order-reductions.md>)

<!-- END GENERATED REFERENCES -->
