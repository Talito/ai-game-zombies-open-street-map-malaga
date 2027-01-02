#!/bin/sh
# Makes models/tx_*.jpg and the leaf pictures from photo scans (all CC0). Needs ffmpeg.
#   sh tools/textures/build.sh <folder>
# The folder holds NAME_diff_1k.jpg and NAME_nor_gl_1k.jpg from https://polyhaven.com/textures for the names below, and from https://ambientcg.com
# LeafSet022_1K-JPG_Color.jpg, _Opacity.jpg, Foliage008_1K-JPG_Color.jpg and _Opacity.jpg.
# Colour is 1024 px for computers and 512 px for phones (_m), relief (n) 512 px for both.
set -e
D=$1; O=$(dirname "$0")/../../models
p() { # name of the scan, name here, quality (2 best ... 31), relief wanted
  ffmpeg -v error -y -i "$D/$1_diff_1k.jpg" -vf "scale=1024:1024:flags=lanczos" -q:v "$3" "$O/tx_$2.jpg"
  ffmpeg -v error -y -i "$D/$1_diff_1k.jpg" -vf "scale=512:512:flags=lanczos" -q:v 5 "$O/tx_$2_m.jpg"
  if [ "$4" != no ]; then ffmpeg -v error -y -i "$D/$1_nor_gl_1k.jpg" -vf "scale=512:512:flags=lanczos" -q:v 5 "$O/tx_$2n.jpg"; fi
}
p kyrenia_castle_wall rubble 7; p medieval_red_brick brick 7; p medieval_blocks_05 block 7; p sandstone_blocks_05 sand 7
p painted_plaster_wall plaster 7; p concrete_wall_007 conc 7; p floor_pavement pav 6; p marble_01 ped 5; p brick_pavement_02 plaza 7
p asphalt_02 asph 6; p dry_ground_rocks earth 7; p leafy_grass grass 8; p palm_tree_bark palm 9; p japanese_camphor_bark bark 8
p clay_roof_tiles_02 roof 7; p weathered_brown_planks wood 5; p painted_metal_shutter shut 7 no; p green_metal_rust metal 5 no
for a in LeafSet022:leaves Foliage008:blades; do
  ffmpeg -v error -y -i "$D/${a%%:*}_1K-JPG_Color.jpg" -i "$D/${a%%:*}_1K-JPG_Opacity.jpg" -filter_complex "[1]format=gray[m];[0][m]alphamerge,scale=420:420:flags=lanczos,format=rgba" "$O/${a##*:}.png"
done
