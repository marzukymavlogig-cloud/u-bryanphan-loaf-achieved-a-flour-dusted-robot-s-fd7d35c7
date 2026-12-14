# Loaf Achieved: A Flour-Dusted Robot's First Sourdough

![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-ff8a3d)
![pure stdlib](https://img.shields.io/badge/renderer-pure%20stdlib-2e8b8b)
![1024x1024 PNG](https://img.shields.io/badge/output-1024%C3%971024%20PNG-d94f3d)

Entry for the make.fun bounty:
https://make.fun/bounty/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7

A tiny, earnest kitchen robot — apron and face dusted white, one glowing
amber eye squinting with pride — hoists a hilariously lopsided sourdough
loaf that sags and droops over the edge of its tilted board. Warm morning
kitchen, flour puffs in the air, a tipped flour bag, and steam curls of
fresh-baked triumph.

## How it works

`main.ts` is a dependency-free software renderer (Node stdlib only, no
network): ellipse / capsule / polygon / arc primitives with radial and
linear shading, soft shadows and glows, seeded flour speckles, rendered
at 2x supersampling and downsampled to a 1024x1024 PNG encoded by hand
with `node:zlib`. It writes `entry.png` to `$MAKEFUN_OUTPUT_DIR`
(default `/output`).

## Run

```sh
MAKEFUN_OUTPUT_DIR=./out node main.ts
```

The picture is deterministic (seeded flour), ~300 KB, and reads at a
glance: hopeful face and sagging loaf dead centre, kitchen warm and
uncluttered around them.
