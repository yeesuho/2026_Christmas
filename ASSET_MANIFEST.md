# 에셋 목록

2026-12-26 기준. H는 Higgsfield로 만든 뒤 압축한 모델, B는 `tools/blender/` 스크립트로 직접 만든 모델입니다. 크기와 삼각형 수는 배포되는 파일을 읽어서 적었습니다.

## 사용 권한

- 카드와 레퍼런스: 사용자 제공. 원본은 수정하지 않았고 빌드에 넣지 않았습니다. 액자 속 카드와 공유 이미지는 `original.png`에서 만든 사본입니다.
- H 모델과 효과음 원본: 사용자의 Higgsfield 계정에서 생성. 상업적으로 쓰려면 해당 서비스 약관을 확인하세요.
- B 모델, 텍스처, 전시된 그림 8점: 이 프로젝트의 코드로 직접 생성. 외부 이미지는 쓰지 않았습니다.
- 캐럴: 저작권이 끝난 곡을 이 프로젝트의 코드로 연주했습니다. 악기 소리는 Versilian Studios가 공개한 낱음 녹음 VCSL과 VSCO 2 CE(CC0 1.0)입니다.
- 글꼴: 고운 바탕(Gowun Batang), SIL Open Font License 1.1. 전문은 [public/fonts/OFL.txt](public/fonts/OFL.txt)에 있습니다.
- 라이브러리: three, gsap, rapier, meshoptimizer. 각 라이선스를 따릅니다.

## 모델 파일

원본은 `assets/raw`, PC용은 `public/models`, 휴대폰용(품질이 보통이나 낮음일 때)은 `public/m/models`에 있습니다. 모두 좌표 정밀도를 줄이고 Meshopt와 gzip으로 묶었으며 텍스처는 WebP입니다. 휴대폰용의 내장 텍스처는 512×512입니다.

| 파일 | 출처 | 삼각형 | 내장 텍스처 | 원본 KB → 압축 KB | 휴대폰용 삼각형 | 휴대폰용 KB |
|---|---|---:|---|---|---:|---:|
| armchair.glb | H | 7,681 | 1024×1024 | 2052 → 88 | 7,681 | 61 |
| cat.glb | H + Blender 리깅 + `tools/cat-skin.mjs` 가중치 | 28,000 | 공유 텍스처/정점색 | 990 → 246 | 같은 파일 | 246 |
| cat_lo.glb | cat의 LOD(Blender) + `tools/cat-skin.mjs` 가중치 | 8,960 | 공유 텍스처/정점색 | 349 → 99 | 같은 파일 | 99 |
| child.glb | H | 11,760 | 1024×1024 | 3277 → 219 | 8,820 | 118 |
| church.glb | B | 42,530 | 공유 텍스처/정점색 | 2125 → 298 | 25,636 | 215 |
| cottage1.glb | H | 13,280 | 1024×1024 | 3599 → 278 | 13,280 | 151 |
| deer.glb | H | 9,259 | 1024×1024 | 3953 → 263 | 9,259 | 98 |
| elder.glb | H | 12,524 | 1024×1024 | 3785 → 293 | 9,392 | 112 |
| frame.glb | B | 88,318 | 공유 텍스처/정점색 | 4998 → 445 | 48,580 | 323 |
| home.glb | B | 62,052 | 공유 텍스처/정점색 | 3404 → 485 | 41,110 | 376 |
| houses.glb | B | 105,264 | 공유 텍스처/정점색 | 5894 → 872 | 62,158 | 638 |
| loco.glb | H | 12,184 | 1024×1024 | 2938 → 233 | 12,184 | 151 |
| man.glb | H | 12,712 | 1024×1024 | 3182 → 187 | 9,534 | 103 |
| museum_front.glb | B | 118 | 공유 텍스처/정점색 | 12 → 3 | 같은 파일 | 3 |
| museum_room.glb | B | 11,414 | 공유 텍스처/정점색 | 592 → 69 | 9,180 | 78 |
| nativity.glb | H | 20,190 | 1024×1024 | 3783 → 264 | 12,114 | 118 |
| nook.glb | B | 22,128 | 공유 텍스처/정점색 | 681 → 138 | 18,024 | 121 |
| props.glb | B | 36,380 | 공유 텍스처/정점색 | 1957 → 214 | 26,594 | 180 |
| rabbit.glb | H | 5,228 | 1024×1024 | 3337 → 175 | 5,228 | 59 |
| sleigh.glb | H | 9,269 | 1024×1024 | 3451 → 253 | 9,269 | 133 |
| snowman.glb | H | 8,098 | 1024×1024 | 2712 → 154 | 8,098 | 85 |
| staff.glb | H | 11,776 | 1024×1024 | 2628 → 155 | 8,830 | 99 |
| stall.glb | H | 11,866 | 1024×1024 | 3912 → 291 | 11,866 | 152 |
| trees.glb | B | 23,394 | 공유 텍스처/정점색 | 1132 → 241 | 같은 파일 | 241 |
| woman1.glb | H | 11,676 | 1024×1024 | 3220 → 210 | 8,756 | 107 |
| woman2.glb | H | 11,934 | 1024×1024 | 3492 → 243 | 8,950 | 102 |
| **합계** | | 597,995 | | 71,452 → 6,418 | 435,015 | 4,169 |

몇 가지는 파일을 그대로 두고 불러올 때 코드로 다듬습니다: 물고기의 지느러미와 무늬, 구유 장면의 동물(어린 양 두 마리로 바꿈), 교회의 뒤창과 굴뚝 밑동, 집의 문짝과 벽난로 가랜드([src/world/World.ts](src/world/World.ts), [Props.ts](src/world/Props.ts), [cut.ts](src/world/cut.ts)).

임시로 넣은 대체 에셋은 없습니다. 교체하면 좋아질 후보는 관람객 얼굴(`woman1`, `woman2`, `man`, `elder`, `staff`, `child`)입니다.

## 텍스처

PC용은 `public/textures`, 휴대폰용은 `public/m/textures`에 있습니다. 휴대폰용은 가로세로가 절반입니다(`sprig`만 같은 크기).

| 파일 | 크기(px) | KB | 휴대폰용 KB |
|---|---|---:|---:|
| art_p1.webp | 1536×960 | 218 | 58 |
| art_p2.webp | 1024×700 | 112 | 30 |
| art_p3.webp | 1024×680 | 104 | 29 |
| art_p4.webp | 700×920 | 91 | 25 |
| art_p5.webp | 1024×760 | 116 | 31 |
| art_p6.webp | 900×760 | 81 | 21 |
| art_p7.webp | 900×700 | 104 | 27 |
| art_p8.webp | 760×760 | 87 | 25 |
| bark_c.webp | 512×1024 | 168 | 35 |
| bark_n.webp | 512×1024 | 343 | 49 |
| beam_c.webp | 1024×512 | 34 | 7 |
| beam_n.webp | 1024×512 | 28 | 3 |
| beam_r.webp | 1024×512 | 5 | 3 |
| card-nocat.webp | 1672×941 | 181 | 41 |
| card-notext.webp | 1672×941 | 145 | 34 |
| card.webp | 1672×941 | 227 | 43 |
| cat_c.webp | 2048×2048 | 353 | 67 |
| env_hall.webp | 768×192 | 53 | 같은 파일 |
| env_village.webp | 768×192 | 64 | 같은 파일 |
| flag_c.webp | 1024×1024 | 139 | 43 |
| flag_n.webp | 1024×1024 | 336 | 65 |
| frost.webp | 512×512 | 131 | 26 |
| ground.webp | 1024×878 | 52 | 같은 파일 |
| ice_c.webp | 1024×1024 | 122 | 42 |
| ice_n.webp | 1024×1024 | 101 | 22 |
| knit_c.webp | 512×512 | 55 | 20 |
| knit_n.webp | 512×512 | 99 | 27 |
| lm_front.webp | 1024×1024 | 33 | 6 |
| lm_room.webp | 2048×2048 | 381 | 67 |
| oak_c.webp | 1024×512 | 24 | 4 |
| oak_n.webp | 1024×512 | 28 | 4 |
| oak_r.webp | 1024×512 | 3 | 2 |
| oakfloor_c.webp | 2048×1024 | 102 | 22 |
| oakfloor_n.webp | 2048×1024 | 122 | 19 |
| oakfloor_r.webp | 2048×1024 | 12 | 6 |
| plank_c.webp | 1024×1024 | 87 | 18 |
| plank_n.webp | 1024×1024 | 60 | 8 |
| plank_r.webp | 1024×1024 | 7 | 3 |
| plaster_c.webp | 1024×1024 | 94 | 15 |
| plaster_n.webp | 1024×1024 | 415 | 71 |
| redplank_c.webp | 1024×1024 | 31 | 8 |
| redplank_n.webp | 1024×1024 | 60 | 10 |
| redplank_r.webp | 1024×1024 | 14 | 7 |
| snow_n.webp | 1024×1024 | 388 | 59 |
| sprig.webp | 512×256 | 77 | 67 |
| stone_c.webp | 1024×1024 | 127 | 35 |
| stone_n.webp | 1024×1024 | 416 | 87 |
| wall_c.webp | 1024×1024 | 15 | 3 |
| wall_n.webp | 1024×1024 | 405 | 70 |
| **합계** | | 6,454 | 1,533 |

- `env_hall`, `env_village`: 금박, 얼음, 눈동자에 비치는 주변 풍경입니다. 미술관과 마을 가운데에서 한 번 찍어 두었습니다. 등불이나 하늘을 크게 바꾸면 `src/dev/bakeenv.ts`와 `tools/images/env.mjs`로 다시 찍습니다.
- `ground.webp`(길, 광장, 오솔길)와 `land.bin`(언덕의 높이와 먼 나무의 자리, 104KB): `node tools/ground.mjs`로 만듭니다.
- `card-nocat.webp`: 엔딩 전용으로 고양이를 지운 카드입니다.
- 그 밖에 `card-textpoints.bin`(글자 입자 위치, 20KB), `public/og/2026-christmas.png`(1200×630), 파비콘 4종이 있습니다.

## 글꼴

| 파일 | 내용 | KB |
|---|---|---:|
| public/fonts/gowun-batang.woff2 | 고운 바탕에서 화면에 쓰는 한글 230자와 영문·기호만 남긴 것 | 39 |

## 소리

`public/audio`에 있습니다. 효과음 네 파일은 로딩 화면이 떠 있는 동안 아래 순서대로 받고, 캐럴은 필요할 때 30초 안팎으로 나눠 받습니다. 알아들을 수 있는 말은 없습니다.

| 파일 | 내용 | 길이(초) | KB |
|---|---|---:|---:|
| hall.mp3 | 미술관: 웅성거림, 구두 소리, 옷깃, 셔터 | 53 | 473 |
| cat.mp3 | 고양이: 바닥별 발소리, 점프, 울음, 골골거림, 집 안, 그림 통과 | 80 | 806 |
| village.mp3 | 마을: 바람, 솔숲, 기차, 교회 종과 문, 노크, 선물, 별 | 62 | 512 |
| rare.mp3 | 드문 소리: 눈덩이, 얼음, 물, 썰매 방울, 부엉이, 새, 사슴 | 33 | 244 |
| radio-0~2.mp3 | 기쁘다 구주 오셨네: 오래된 라디오에서 나오는 실로폰 | 95 | 719 |
| village-0~4.mp3 | 징글벨, 고요한 밤, Deck the Halls: 첼레스타, 오르골, 하프, 현 | 137 | 1,412 |

- 효과음 원본은 Higgsfield로 만든 `assets/audio/raw`의 FLAC 62개입니다. 녹음마다 분석 모델의 평가와 다듬을 점을 [manifest.json](assets/audio/raw/manifest.json)에 적어 두었습니다. [tools/audio/build.py](tools/audio/build.py)가 자르고 다듬어 소리 60가지를 위 네 파일로 묶습니다. 고양이 숨소리, 얼음 갈라지는 소리, 라디오 잡음은 코드로 만들었습니다. 그림을 통과할 때의 낮은 울림은 코드로 만든 바람결에 녹음을 섞은 것입니다.
- 캐럴은 저작권이 끝난 곡만 썼습니다: ANTIOCH(Lowell Mason, 1839), Jingle Bells(J. L. Pierpont, 1857), Stille Nacht(F. X. Gruber, 1818), Nos Galan(웨일스 민요). 악보([scores.py](tools/audio/scores.py))를 실제 악기의 낱음 녹음으로 연주했습니다. 실로폰, 비브라폰, 글로켄슈필, 썰매 방울은 VCSL, 하프, 더블베이스, 바이올린, 비올라, 첼로는 VSCO 2 CE입니다. 알맞은 녹음을 찾지 못한 첼레스타와 오르골만 악기 모델([instruments.py](tools/audio/instruments.py))로 만들었습니다.
- 악기 녹음은 저장소에 넣지 않았습니다. [samples.py](tools/audio/samples.py)가 정해 둔 판에서 필요한 음만 약 190MB를 처음 한 번 내려받습니다.
- 버린 시안: 음악 생성 모델(elevenlabs_music_v2_5)로 만든 징글벨과 기쁘다 구주 오셨네. 두 곡 모두 가락이 원래 곡과 달라 쓰지 않았습니다.
- 다시 만들 때는 `build.py`와 [carols.py](tools/audio/carols.py)를 실행합니다. 명령은 각 파일 첫머리에 있습니다.

## 에셋 제작 방식

- 고양이는 `seedream_5_5`로 만든 [캐릭터 시트](docs/captures/cat-character-sheet.jpg)의 네 가지 시점을 바탕으로 `meshy_multi_image_to_3d`에서 모델링했습니다.
- 관람객과 소품은 `meshy_t3_preview_text_to_3d`로 만들었습니다. 관람객의 움직임은 코드로 구현했습니다.
- 효과음은 `mirelo_text_to_sfx_2`로 생성한 뒤 장면별로 편집했습니다. 원본 녹음과 편집 방법은 [소리](#소리) 항목에 정리했습니다.
