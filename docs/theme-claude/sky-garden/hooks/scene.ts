// Vẽ hai cảnh trong terminal: trời đêm (lúc Claude làm) và màn ăn mừng (lúc làm xong).
// Mọi vị trí tính theo mili giây đã trôi qua nên máy bận chỉ lỡ khung chứ hình không chạy chậm lại.
// Mỗi ô là 3 số [mã ký tự, màu chữ, màu nền], đúng định dạng của Raster.
import type { Stage } from '../types'

export const CLOUD_BIG = [
  '.......######.........',
  '....############......',
  '..################....',
  '.####################.',
  '######################',
  '.####################.',
  '...################...',
] as const
export const CLOUD_SMALL = ['....######....', '..##########..', '##############', '.############.', '...########...'] as const
export const PLANT = [
  '..##....',
  '.####...',
  '..##.##.',
  '...####.',
  '.##.##..',
  '####.#..',
  '.##..#..',
  '.....#..',
] as const

export const ROWS = 8 // cả hai cảnh cao bằng nhau nên lúc chuyển cảnh khung chat không bị giật
export const SKY_OUT_MS = 1200 // trời đêm tan hết
export const PARTY_OUT_MS = 600 // màn ăn mừng tan hết
const NONE = 0x01000000 // màu mặc định của terminal

const rgb = (hex: string) => parseInt(hex.slice(1), 16)
// pha màu a → b, k = 0..1
const mix = (a: number, b: number, k: number) => {
  const part = (s: number) => {
    const p = (a >> s) & 255

    return Math.round(p + (((b >> s) & 255) - p) * k) << s
  }

  return part(16) | part(8) | part(0)
}
// làm tròn mức pha để số màu không vượt quá mức Raster vẽ được
const step = (k: number, n: number) => Math.round(Math.max(0, Math.min(1, k)) * n) / n
const ease = (k: number) => k * k * (3 - 2 * k)
// số giả ngẫu nhiên cố định 0..1
const noise = (x: number, y: number) => {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453

  return n - Math.floor(n)
}
const code = (ch: string) => ch.charCodeAt(0)

const [SPACE, UPPER, LOWER, FULL] = [code(' '), code('▀'), code('▄'), code('█')]
const STAR_CH = ['·', '⋆', '·', '✦'].map(code)
const [SKY_TOP, SKY_LOW, GROUND] = [rgb('#0b1044'), rgb('#26317f'), rgb('#080c2c')]
const SPARKLE = rgb('#c9cdf5')

// ---------------------------------------------------------------------------
// Trời đêm: mỗi ô chữ chứa 2 điểm ảnh (nửa trên / nửa dưới) nên điểm ảnh gần vuông
// ---------------------------------------------------------------------------
// ms: thời gian trôi qua một cột; left: chỗ đứng lúc đầu (một đám bên trái, một đám sau trăng như ảnh mẫu)
const CLOUDS = [
  { mask: CLOUD_BIG, y: 4, ms: 3000, left: (w: number) => w * 0.12, c: [rgb('#3c49a6'), rgb('#2c3788')] },
  { mask: CLOUD_BIG, y: 5, ms: 5000, left: (w: number) => w - 38, c: [rgb('#3c49a6'), rgb('#2c3788')] },
  { mask: CLOUD_SMALL, y: 7, ms: 4000, left: (w: number) => w * 0.48, c: [rgb('#323e97'), rgb('#27317c')] },
]

type Still = ReturnType<typeof buildStill>
let still: Still | undefined

// phần đứng yên (nền, quầng sáng, trăng, cây, thứ tự tan): tính một lần cho mỗi kích thước
function buildStill(width: number, rows: number) {
  const high = rows * 2
  const base = new Uint32Array(width * high)
  const over = new Int32Array(width * high).fill(-1) // trăng và cây nằm trước mây
  const melt = new Float32Array(width * high)
  const mx = width - Math.min(20, Math.floor(width / 3))
  const my = 6
  const front = (x: number, y: number, c: number) => {
    if (x >= 0 && x < width && y >= 0 && y < high) over[y * width + x] = c
  }

  for (let y = 0; y < high; y += 1) {
    const plain = y >= high - 3 ? GROUND : mix(SKY_TOP, SKY_LOW, y / high)
    for (let x = 0; x < width; x += 1) {
      const k = y >= high - 3 ? 0 : Math.ceil((1 - Math.hypot(x - mx, y - my) / 18) * 4) / 4
      base[y * width + x] = k > 0 ? mix(plain, rgb('#8d93b8'), k * 0.3) : plain
      melt[y * width + x] = noise(x, y) * 0.75 + (y / high) * 0.25
    }
  }
  // trăng khuyết: viền kem phía trên và bên phải, phần còn lại xám xanh
  for (let y = -5; y <= 5; y += 1) {
    for (let x = -5; x <= 5; x += 1) {
      if (x * x + y * y > 28) continue
      const isLit = (x + 1.4) ** 2 + (y - 1.7) ** 2 > 23
      const isEven = (x + y) % 2 === 0
      front(mx + x, my + y, rgb(isLit ? (isEven ? '#fffbe0' : '#f3e292') : isEven ? '#9299c9' : '#777eb0'))
    }
  }
  const plantX = Math.min(Math.floor(width * 0.6), mx - 16)
  PLANT.forEach((r, y) => [...r].forEach((p, x) => p === '#' && front(plantX + x, high - 9 + y, rgb((x + y) % 2 ? '#a9a791' : '#d8d5bd'))))

  const stars = Array.from({ length: Math.floor(width / 2.5) }, (_, i) => ({
    x: Math.floor(noise(i, 3) * width),
    row: Math.floor(noise(i, 8) * (rows - 2)),
    ch: STAR_CH[i % STAR_CH.length] ?? SPACE,
    phase: i * 1.7,
  })).filter(s => over[s.row * 2 * width + s.x] === -1 && over[(s.row * 2 + 1) * width + s.x] === -1)

  return { width, rows, base, over, melt, stars, px: new Uint32Array(width * high), cloudy: new Uint8Array(width * high) }
}

// gone: phần đã tan, 0 = đủ cảnh, 1 = không còn gì
function drawSky(out: Uint32Array, width: number, rows: number, ms: number, gone: number) {
  if (still === undefined || still.width !== width || still.rows !== rows) still = buildStill(width, rows)
  const { base, over, melt, stars, px, cloudy } = still
  const high = rows * 2
  px.set(base)
  cloudy.fill(0)

  // mây trôi từng điểm ảnh trọn vẹn, không pha màu ở mép nên luôn sắc nét
  const loop = width + 24
  for (const cl of CLOUDS) {
    const left = (Math.floor(cl.left(width) + ms / cl.ms + 22) % loop) - 22
    cl.mask.forEach((r, y) => {
      for (let x = 0; x < r.length; x += 1) {
        if (r[x] !== '#' || left + x < 0 || left + x >= width) continue
        const i = (cl.y + y) * width + left + x
        px[i] = cl.c[(x + y) % 2] ?? 0
        cloudy[i] = 1
      }
    })
  }
  for (let i = 0; i < px.length; i += 1) {
    const c = over[i] ?? -1
    if (c >= 0) px[i] = c
  }

  const isMelting = gone > 0
  // điểm ảnh sắp tan thì sáng lên như sao rồi mới mất
  const lit = (i: number) => {
    const c = px[i] ?? 0
    const rest = (melt[i] ?? 0) - gone * 1.02

    return rest < 0 ? -1 : isMelting && rest < 0.12 ? mix(c, SPARKLE, step(1 - rest / 0.12, 4) * 0.35) : c
  }
  for (let r = 0; r < rows; r += 1) {
    for (let x = 0; x < width; x += 1) {
      const up = lit(r * 2 * width + x)
      const low = lit((r * 2 + 1) * width + x)
      const o = (r * width + x) * 3

      if (up < 0 && low < 0) {
        // ô đã tan để lại một đốm sao, tắt dần
        const isStar = gone < 1 && noise(x + 5, r + 9) < 0.18 * (1 - gone)
        out[o] = isStar ? (STAR_CH[(x + r) % STAR_CH.length] ?? SPACE) : SPACE
        out[o + 1] = isStar ? mix(0xf4f0ff, 0x4a5190, step(gone, 8)) : NONE
        out[o + 2] = NONE
      } else {
        out[o] = up < 0 ? LOWER : low >= 0 && up === low ? SPACE : UPPER
        out[o + 1] = up < 0 ? low : up
        out[o + 2] = up < 0 || low < 0 ? NONE : low
      }
    }
  }

  // sao sáng mờ dần đều, chỉ nằm trên nền trời (không đè lên trăng, mây, cây)
  for (const star of stars) {
    const i = star.row * 2 * width + star.x
    const o = (star.row * width + star.x) * 3
    if (cloudy[i] === 1 || cloudy[i + width] === 1 || (melt[i] ?? 0) < gone + 0.12) continue
    out[o] = star.ch
    out[o + 1] = mix(0x8c95dc, 0xffffff, step(0.5 + 0.5 * Math.sin(ms / 1000 + star.phase), 6))
    out[o + 2] = px[i] ?? NONE
  }
}

// ---------------------------------------------------------------------------
// Ăn mừng: một cụm nhỏ gọn ở giữa. Nhân vật pixel cam nhún nhảy, pháo hoa hai màu và vườn hoa nhiều màu hai bên.
// Không chớp trắng, không nhấp nháy: mọi thứ sáng lên rồi mờ dần cho dễ chịu mắt.
// ---------------------------------------------------------------------------
const ORANGE = rgb('#e07b5a')
const EYE = rgb('#1a1a1a')
// thân cam, 2 mắt là 2 vạch đen dọc, 2 tay chìa ra, 4 chân. # = thân, E = mắt.
// Mỗi điểm ảnh rộng 1 cột, cao nửa dòng nên vuông và nhảy êm từng nửa dòng.
const SPRITE = [
  '..##########..',
  '..##E####E##..',
  '..##E####E##..',
  '##############',
  '##############',
  '..##########..',
  '...#.#..#.#...',
]
const PARTY_W = 64
const MID = PARTY_W / 2
const CAPTION_ROW = ROWS - 1
const GRASS_ROW = ROWS - 2
const JUMP_MS = 1000
const JUMP = 4 // cao 4 nửa dòng
const CAPTION = ['#ff9aa8', '#ffc98a', '#ffe58a', '#a8e6b0', '#9fd8f5', '#cdb4ff'].map(rgb)
const CAPTION_MS = 3000 // dải màu trôi qua chữ, mỗi màu 3 giây
const NIGHT = rgb('#1b2150')
const LOOP_MS = 6400 // một vòng pháo hoa
const RISE_MS = 600 // đốm sáng bay lên
const LIFE_MS = 1700 // từ lúc nở tới khi tàn hết
// 14 chùm nở lần lượt trái – phải: x tính từ giữa, y là dòng, độ to, màu vòng ngoài, màu vòng trong
const BURSTS = [
  [-15, 1.8, 2.2, '#ff6b81', '#ffd166'],
  [17, 1.6, 2.3, '#4cc9f0', '#f9a8d4'],
  [-25, 2.2, 2, '#b388ff', '#7bed9f'],
  [26, 2.4, 2, '#ffd166', '#ff6b81'],
  [-20, 1.4, 1.7, '#7bed9f', '#ffd166'],
  [13, 1.2, 1.6, '#ff9f43', '#b388ff'],
  [-28, 1.6, 1.6, '#f78fb3', '#4cc9f0'],
  [22, 1.8, 2.3, '#b388ff', '#ffd166'],
  [-13, 1.2, 1.6, '#4cc9f0', '#ffffff'],
  [28, 1.4, 1.6, '#7bed9f', '#f78fb3'],
  [-23, 2, 2.3, '#ff9f43', '#4cc9f0'],
  [15, 2.2, 2, '#ff6b81', '#7bed9f'],
  [-17, 2.4, 1.8, '#ffd166', '#b388ff'],
  [24, 1.2, 1.7, '#f78fb3', '#ffd166'],
].map(([x, y, size, c, inner], i, all) => ({
  x: MID + Number(x),
  y: Number(y),
  size: Number(size),
  colors: [rgb(String(c)), rgb(String(inner))] as const,
  at: (i * LOOP_MS) / all.length,
}))
// vòng ngoài 12 tia, vòng trong 6 tia
const SPARKS = Array.from({ length: 18 }, (_, k) => {
  const [a, r] = k < 12 ? [(Math.PI * k) / 6, 1] : [(Math.PI * (k + 0.5)) / 3, 0.5]

  return { dx: Math.cos(a) * r * 2, dy: Math.sin(a) * r, ring: k < 12 ? 0 : 1 } as const
})
const BLOOMS = ['#ff6b9a', '#ffd166', '#b388ff', '#ff8a5c', '#6ec8f5', '#ff9fc0', '#f4f0ff'].map(rgb)
// vườn hoa hai bên: cây thấp, cây cao xen kẽ, mỗi bông một màu
const FLOWERS = [1, 4, 7, 10, 13, 16, 19, 22, 41, 44, 47, 50, 53, 56, 59, 62].map((x, i) => ({
  x,
  isTall: i % 2 === 1,
  ch: code(['✿', '❀', '✾', '❁'][i % 4] ?? '✿'),
  c: BLOOMS[(i * 3) % BLOOMS.length] ?? 0,
}))
// vài cánh hoa rơi chậm hai bên
const PETAL_MS = 7000
const PETALS = [5, 12, 18, 43, 51, 58].map((x, i) => ({ x, at: (i * 5 * PETAL_MS) / 12, c: BLOOMS[(i * 2 + 1) % BLOOMS.length] ?? 0 }))
const DOTS = [0x01, 0x08, 0x02, 0x10, 0x04, 0x20, 0x40, 0x80] // chấm nổi 2×4 trong một ô

function drawParty(width: number, ms: number) {
  const cells = new Uint32Array(width * ROWS * 3) // ký tự 0 = ô trống, để lộ phía sau
  for (let i = 0; i < cells.length; i += 3) {
    cells[i + 1] = NONE
    cells[i + 2] = NONE
  }
  const ox = Math.floor((width - PARTY_W) / 2) // màn hẹp hơn cụm thì cắt đều hai bên
  const put = (x: number, y: number, ch: number, c: number, bg = NONE) => {
    if (ox + x < 0 || ox + x >= width || y < 0 || y >= ROWS) return
    cells.set([ch, c, bg], (y * width + ox + x) * 3)
  }
  // chấm nhỏ đặt được ở 1/2 cột và 1/4 dòng nên tia pháo bay êm
  const dot = (x: number, y: number, c: number) => {
    const [cx, cy] = [Math.floor(x), Math.floor(y)]
    if (ox + cx < 0 || ox + cx >= width || cy < 0 || cy >= GRASS_ROW) return
    const o = (cy * width + ox + cx) * 3
    const bit = DOTS[Math.floor((y - cy) * 4) * 2 + Math.floor((x - cx) * 2)] ?? 1
    cells[o] = (cells[o] || 0x2800) | bit
    cells[o + 1] = c
  }

  for (const b of BURSTS) {
    const age = (ms - b.at + LOOP_MS) % LOOP_MS
    if (age < RISE_MS) {
      // đốm sáng bay lên, chậm dần khi gần đỉnh, kéo theo vệt mờ
      for (let k = 2; k >= 0; k -= 1) {
        const t = Math.max(0, age - k * 60) / RISE_MS
        dot(b.x + 0.5, GRASS_ROW - 0.1 - (GRASS_ROW - b.y) * (1 - (1 - t) ** 2), mix(0xffd9a0, NIGHT, k * 0.3))
      }
    } else if (age < RISE_MS + LIFE_MS) {
      // nở tròn nhanh rồi chậm lại, rơi nhẹ và mờ dần
      const t = (age - RISE_MS) / LIFE_MS
      const at = (u: number) => b.size * (1 - Math.exp(-u * 5))
      for (const [back, dim] of [[0.07, 0.4], [0, 0]] as const) {
        const u = Math.max(0, t - back)
        const colors = b.colors.map(c => mix(c, NIGHT, step(dim + t * t * 0.9, 10)))
        for (const s of SPARKS) dot(b.x + 0.5 + s.dx * at(u), b.y + 0.5 + s.dy * at(u) + u * u * 1.2, colors[s.ring] ?? 0)
      }
    }
  }

  for (const p of PETALS) {
    const y = (((ms + p.at) % PETAL_MS) / PETAL_MS) * GRASS_ROW
    put(Math.round(p.x + Math.sin(y + p.at) * 1.5), Math.floor(y), code('❀'), mix(p.c, NIGHT, 0.25))
  }

  // thảm cỏ và hoa hai bên
  for (let x = 0; x < PARTY_W; x += 1) if (Math.abs(x + 0.5 - MID) > 9) put(x, GRASS_ROW, code('▂'), rgb(x % 2 ? '#4f9a5b' : '#62b36c'))
  for (const f of FLOWERS) {
    if (f.isTall) put(f.x, GRASS_ROW - 1, code('│'), rgb('#6fbf7a'))
    put(f.x, GRASS_ROW - (f.isTall ? 2 : 1), f.ch, f.c)
  }

  // cú nhảy: chạm đất một nhịp ngắn, bật lên, lơ lửng rồi rơi
  const t = Math.max(0, ((ms % JUMP_MS) / JUMP_MS - 0.15) / 0.85)
  const height = 4 * t * (1 - t)
  const top = GRASS_ROW * 2 - SPRITE.length - Math.round(height * JUMP)
  const left = MID - 7
  const pixel = (x: number, half: number) => {
    const p = SPRITE[half - top]?.[x]

    return p === '#' ? ORANGE : p === 'E' ? EYE : -1
  }
  for (let y = Math.floor(top / 2); y < GRASS_ROW; y += 1) {
    for (let x = 0; x < 14; x += 1) {
      const [up, low] = [pixel(x, y * 2), pixel(x, y * 2 + 1)]
      if (up >= 0 && low >= 0) put(left + x, y, up === low ? FULL : UPPER, up, up === low ? NONE : low)
      else if (up >= 0 || low >= 0) put(left + x, y, up >= 0 ? UPPER : LOWER, Math.max(up, low))
    }
  }
  // bóng dưới chân, nhỏ lại khi bật cao
  const half = 6 - Math.round(height * 2)
  for (let x = -half; x < half; x += 1) put(MID + x, GRASS_ROW, code('▔'), 0x5c5c66)

  const text = '✦ Chúc mừng bạn đã hoàn thành! ✦'.normalize('NFC')
  const start = Math.floor((PARTY_W - text.length) / 2)
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === ' ') continue
    const turn = ms / CAPTION_MS + (text.length - i) / 8
    const at = Math.floor(turn)
    const ink = mix(CAPTION[at % CAPTION.length] ?? 0, CAPTION[(at + 1) % CAPTION.length] ?? 0, step(turn - at, 12))
    put(start + i, CAPTION_ROW, text.charCodeAt(i), ink)
  }

  return cells
}

// đặt màn ăn mừng lên trên những gì đã vẽ; gone: phần đã tan thành đốm sáng
function addParty(out: Uint32Array, width: number, rows: number, ms: number, gone: number) {
  const cells = drawParty(width, ms)
  const skip = ROWS - rows // khung thấp thì bỏ bớt dòng phía trên, giữ nhân vật và dòng chữ
  for (let r = 0; r < rows; r += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = ((r + skip) * width + x) * 3
      const ch = cells[i] ?? 0
      if (ch === 0) continue
      const o = (r * width + x) * 3
      let c = cells[i + 1] ?? NONE
      const rest = noise(x + 31, r + 17) - gone * 1.02
      if (rest < 0) {
        // vừa tan: còn lại một đốm sáng nhỏ rồi tắt hẳn
        if (rest < -0.25 || gone >= 1) continue
        out[o] = code('·')
        out[o + 1] = mix(c, SPARKLE, 0.5)
        continue
      }
      if (gone > 0 && rest < 0.2) c = mix(c, 0xffffff, step(1 - rest / 0.2, 4) * 0.6)
      out[o] = ch
      out[o + 1] = c
      const bg = cells[i + 2] ?? NONE
      if (bg !== NONE) out[o + 2] = bg
    }
  }
}

// một khung hoàn chỉnh tại thời điểm now
export function drawStage(stage: Stage, isHidden: boolean, width: number, rows: number, now: number) {
  const out = new Uint32Array(width * rows * 3)
  const { sky, party } = stage

  if (sky !== null && !isHidden) {
    drawSky(out, width, rows, Math.max(0, now - sky.at), sky.out === null ? 0 : ease(Math.min(1, (now - sky.out) / SKY_OUT_MS)))
  } else {
    for (let i = 0; i < out.length; i += 3) {
      out[i] = SPACE
      out[i + 1] = NONE
      out[i + 2] = NONE
    }
  }
  if (party !== null) {
    const gone = party.out === null ? 0 : Math.min(1, (now - party.out) / PARTY_OUT_MS)
    if (gone < 1) addParty(out, width, rows, Math.max(0, now - party.at), gone)
  }

  return out
}
