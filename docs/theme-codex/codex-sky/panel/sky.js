// Bầu trời pixel: trời đêm cho Claude, trời sáng cho Codex (chọn bằng data-agent trong file HTML).
// Rảnh → trời yên, nhân vật ngủ; đang làm → trăng/mặt trời và mây hiện ngay;
// làm xong → trời tan thành sao, lộ dần cảnh ăn mừng phía sau.
// Mọi hình đều vẽ sẵn một lần; mỗi khung chỉ dán lại ảnh có sẵn nên nhẹ.
const view = document.getElementById('view')
const say = document.getElementById('say')
const screen = view.getContext('2d')
const AGENT = document.body.dataset.agent // claude | codex
const NAME = AGENT === 'claude' ? 'Claude' : 'Codex'
const isDay = AGENT === 'codex'
const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches

const OUT_MS = 1600
const FRAME_MS = { rest: isDay ? 33 : 80, sky: 15, out: 15, party: 15 } // rảnh thì vẽ thưa cho nhẹ máy
const CLOUD = ['.......######.........', '....############......', '..################....', '.####################.', '######################', '.####################.', '...################...']
const SMALL = ['....######....', '..##########..', '##############', '.############.', '...########...']
const PLANT = ['..##....', '.####...', '..##.##.', '...####.', '.##.##..', '####.#..', '.##..#..', '.....#..']
const HERO = ['..##########..', '..##E####E##..', '..##E####E##..', '##############', '##############', '..##########..', '...#.#..#.#...']
const SLEEPER = ['..##########..', '..##########..', '..#EE####EE#..', '##############', '##############', '..##########..', '...#.#..#.#...']
const BLOOM = isDay ? ['.#.#.', '#####', '.#o#.', '#####', '.#.#.'] : ['.#.#.', '##o##', '.#.#.']
const ZED = ['####', '..#.', '.#..', '####']
const DAY_CLOUD = ['...........#########....', '...######.###########...', '..####################..', '.######################.', '########################', '########################', '########################', '########################', '.######################.']
const DAY_SUN_CLOUD = ['.......#####..............', '......########............', '.....##########...........', '....############..........', '...###############........', '.#######################..', '##########################', '..######################..', '....#################.....']
const DAY_PLANT = ['...#....', '..##.##.', '.##.##..', '.#.###..', '...#.##.', '##.###..', '.####..#', '...##.##', '...###..', '...##...']
// trời sáng cần màu đậm hơn để nổi trên nền nhạt
const COLORS = isDay
  ? ['#f2506e', '#f59f00', '#1595d3', '#8b5cf6', '#27a862', '#f76b1c', '#e0468f']
  : ['#ff6b81', '#ffd166', '#4cc9f0', '#b388ff', '#7bed9f', '#ff9f43', '#f78fb3']

const noise = (x, y) => {
  const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
  return n - Math.floor(n)
}
const layer = (w, h, draw) => {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.ceil(w))
  c.height = Math.max(1, Math.ceil(h))
  draw(c.getContext('2d'))
  return c
}
// mỗi điểm ảnh là một ô vuông, chừa khe nhỏ giữa các ô như ảnh mẫu
const stamp = (c, mask, x, y, size, gap, color) =>
  mask.forEach((row, r) => [...row].forEach((p, i) => {
    if (p === '.') return
    c.fillStyle = color(p, i, r)
    c.fillRect(x + i * size, y + r * size, size - gap, size - gap)
  }))

// nhân vật của Codex là ảnh có sẵn; nhân vật của Claude vẽ bằng ô vuông
const face = new Image()
let W = 0, H = 0, cell = 8, gap = 1, floor = 0
let night, moon, rays, plant, clouds, stars, grass, garden, blooms, warm, hero, sleeper, heroSize
let cover // lớp trời đang tan, bị đục lỗ dần
function build() {
  const dpr = window.devicePixelRatio || 1
  W = view.width = Math.max(1, Math.round(innerWidth * dpr))
  H = view.height = Math.max(1, Math.round(innerHeight * dpr))
  cell = Math.max(4, Math.round(Math.min(W / 44, H / 40)))
  gap = Math.max(1, Math.round(cell / 8))
  floor = Math.round(H * 0.8)
  cover = layer(W, H, () => {})
  night = isDay ? dayBackdrop() : layer(W, H, c => {
    const a = c.createLinearGradient(0, 0, 0, floor)
    a.addColorStop(0, '#090d3a')
    a.addColorStop(0.55, '#18206a')
    a.addColorStop(1, '#3542a0')
    c.fillStyle = a
    c.fillRect(0, 0, W, floor)
    // hai dãy đồi bậc thang ở chân trời
    for (const [color, base, tall, wide, shift] of [['#222c7c', 4, 3, 7, 0], ['#151c58', 1.6, 2, 5, 2]]) {
      c.fillStyle = color
      for (let x = 0; x * cell < W; x += 1) {
        const top = Math.round(base + tall * Math.sin(x / wide + shift) * Math.cos(x / (wide * 2.3)))
        if (top > 0) c.fillRect(x * cell, floor - top * cell, cell, top * cell)
      }
    }
    c.fillStyle = '#080c2c'
    c.fillRect(0, floor, W, H - floor)
  })
  moon = isDay ? sunDisc() : layer(cell * 40, cell * 40, c => {
    const m = cell * 20
    const halo = c.createRadialGradient(m, m, cell * 5, m, m, cell * 19)
    halo.addColorStop(0, 'rgba(190,200,255,.34)')
    halo.addColorStop(0.5, 'rgba(150,165,245,.12)')
    halo.addColorStop(1, 'rgba(150,165,245,0)')
    c.fillStyle = halo
    c.fillRect(0, 0, cell * 40, cell * 40)
    for (let y = -6; y <= 6; y += 1) for (let x = -6; x <= 6; x += 1) {
      if (x * x + y * y > 40) continue
      const isLit = (x + 1.6) ** 2 + (y - 2) ** 2 > 34
      c.fillStyle = isLit ? '#d9c27a' : '#6d74a8'
      c.fillRect(m + x * cell, m + y * cell, cell, cell)
      c.fillStyle = isLit ? '#fff3b8' : '#8d94c6'
      c.fillRect(m + x * cell, m + y * cell, cell - gap, cell - gap)
    }
  })
  if (isDay) {
    rays = sunRays()
    warm = layer(W, H, c => {
      const a = c.createRadialGradient(W - cell * 10, cell * 10, cell * 4, W - cell * 10, cell * 10, H * 0.85)
      a.addColorStop(0, 'rgba(255,214,90,.85)')
      a.addColorStop(0.35, 'rgba(255,232,140,.5)')
      a.addColorStop(1, 'rgba(255,244,200,0)')
      c.fillStyle = a
      c.fillRect(0, 0, W, H)
    })
  }
  plant = isDay
    ? layer(cell * 8, cell * 10, c => stamp(c, DAY_PLANT, 0, 0, cell, gap, (p, i, r) => ['#fbd98a', '#fbd98a', '#fbcf85', '#fbc683', '#fabb80', '#f8ae7c', '#f7a67a', '#f69d77', '#f59674', '#f59071'][r]))
    : layer(cell * 8, cell * 8, c => stamp(c, PLANT, 0, 0, cell, gap, (p, i) => (i > 3 ? '#e6e2c6' : '#bdb99d')))
  // khe giữa các ô tô màu đậm hơn thay vì để trống, nên mây trôi không bị nhấp nháy
  const tones = [['#6675dc', '#5363cb', '#4453b5'], ['#4f5dc0', '#4351ae', '#38459b'], ['#424fae', '#39459d', '#303b8b']]
  clouds = isDay ? dayClouds() : [[SMALL, 2, 0.2, 25, 52], [CLOUD, 1, 0.5, 9, 40], [CLOUD, 0, 0.04, 14, 26]].map(([mask, tone, x, y, sec]) => ({
    img: layer((mask[0].length + 2) * cell, (mask.length + 2) * cell, c => {
      stamp(c, mask, cell, cell, cell, 0, () => ['#3f4cae', '#323e92', '#2b3582'][tone])
      stamp(c, mask, cell, cell, cell, gap, (p, i, r) => tones[tone][r < 2 ? 0 : r < mask.length - 2 ? 1 : 2])
    }),
    x: x * W,
    y: y * cell,
    speed: (cell * 10) / (sec * 1000),
  }))
  stars = Array.from({ length: Math.round((W * floor) / (cell * cell * 30)) }, (_, i) => ({
    x: Math.floor(noise(i, 3) * W),
    y: Math.floor(noise(i, 8) ** 1.25 * floor * 0.86),
    s: Math.max(1, Math.round(cell * (i % 5 ? 0.2 : 0.34))),
    isBig: i % 11 === 0,
    color: isDay ? '#ffffff' : ['#ffffff', '#cfd8ff', '#fff3cf'][i % 3],
    pace: 900 + noise(i, 5) * 1400,
    phase: i * 1.7,
  }))
  grass = layer(W, H, c => {
    c.fillStyle = '#4f9a5b'
    c.fillRect(0, floor, W, cell)
    c.fillStyle = '#3c7d49'
    for (let x = 0; x * cell < W; x += 2) c.fillRect(x * cell, floor + cell * 0.5, cell, cell * 0.5)
  })
  garden = layer(W, H, c => {
    c.drawImage(grass, 0, 0)
    const step = cell * (isDay ? 4.4 : 5.5)
    for (let i = 0; i * step < W - cell * 3; i += 1) {
      const tall = (isDay ? [2, 5, 3, 1, 4] : [2, 4, 3])[i % (isDay ? 5 : 3)]
      const x = Math.round(cell * 0.8 + i * step)
      c.fillStyle = '#6fbf7a'
      c.fillRect(x + cell * 1.6, floor - tall * cell, Math.max(2, cell * 0.4), tall * cell)
      stamp(c, BLOOM, x, floor - (tall + (isDay ? 3 : 2)) * cell, Math.round(cell * 0.8), 0, p => (p === 'o' ? (isDay ? '#ffc83d' : '#fff3b8') : COLORS[(i * 3) % 7]))
    }
  })
  if (isDay) blooms = COLORS.map(color => layer(5 * cell, 5 * cell, c => stamp(c, BLOOM, 0, 0, cell, 0, p => (p === 'o' ? '#ffc83d' : color))))
  heroSize = Math.round(cell * 1.15)
  const body = dim => (p, i, r) => (p === 'E' ? '#1a1a1a' : dim ? (r ? '#a85f4d' : '#b96c58') : r ? '#e07b5a' : '#ee9070')
  if (isDay) {
    hero = sleeper = layer(11 * heroSize, 11 * heroSize, c => {
      c.imageSmoothingQuality = 'high'
      if (face.naturalWidth) c.drawImage(face, 0, 0, 11 * heroSize, 11 * heroSize)
    })
    return
  }
  hero = layer(14 * heroSize, 7 * heroSize, c => stamp(c, HERO, 0, 0, heroSize, 0, body(false)))
  sleeper = layer(14 * heroSize, 7 * heroSize, c => stamp(c, SLEEPER, 0, 0, heroSize, 0, body(true)))
}

// ---- trời sáng: nền xanh nhạt ngả kem, mặt trời ô vuông có tia nắng, mây trắng ----
function dayBackdrop() {
  return layer(W, H, c => {
    const a = c.createLinearGradient(0, 0, 0, H)
    a.addColorStop(0, '#b4ddff')
    a.addColorStop(0.4, '#cfe8fb')
    a.addColorStop(0.72, '#e9f3f8')
    a.addColorStop(1, '#fcf8ec')
    c.fillStyle = a
    c.fillRect(0, 0, W, H)
  })
}
function sunRays() {
  const m = cell * 28
  return layer(m * 2, m * 2, c => {
    const glow = (near, far) => {
      const a = c.createRadialGradient(m, m, cell * 4, m, m, m)
      a.addColorStop(0, near)
      a.addColorStop(0.45, far)
      a.addColorStop(1, 'rgba(255,240,170,0)')
      return a
    }
    c.fillStyle = glow('rgba(255,233,140,.75)', 'rgba(255,240,170,.28)')
    c.fillRect(0, 0, m * 2, m * 2)
    c.fillStyle = glow('rgba(255,236,150,.6)', 'rgba(255,243,185,.28)')
    for (let i = 0; i < 12; i += 1) {
      const at = (Math.PI * 2 * i) / 12
      c.beginPath()
      c.moveTo(m, m)
      c.arc(m, m, m, at, at + Math.PI / 12)
      c.fill()
    }
  })
}
function sunDisc() {
  return layer(cell * 40, cell * 40, c => {
    const m = cell * 20
    for (let y = -5; y <= 5; y += 1) for (let x = -5; x <= 5; x += 1) {
      const far = x * x + y * y
      if (far > 29) continue
      const [base, top] = far > 19 ? ['#f7cf96', '#fbb968'] : far > 10 ? ['#ffe9a6', '#ffdd80'] : far > 3 ? ['#fff5cf', '#fff0b5'] : ['#ffffff', '#ffffff']
      c.fillStyle = base
      c.fillRect(m + (x - 0.5) * cell, m + (y - 0.5) * cell, cell, cell)
      c.fillStyle = top
      c.fillRect(m + (x - 0.5) * cell, m + (y - 0.5) * cell, cell - gap, cell - gap)
    }
  })
}
function dayClouds() {
  // [hình, chỗ đứng trên đường bay 0–1, độ cao, độ rõ]; đám đầu tiên luôn nằm sau mặt trời.
  // Các đám bay cùng tốc độ và so le nhau nên không bao giờ dồn thành một cụm
  const row = (part, least) => Math.max(least, Math.round((floor * part) / cell)) * cell
  return [[DAY_SUN_CLOUD, 0, cell * 9, 1], [SMALL, 0.2, cell * 2, 0.7], [DAY_CLOUD, 0.45, row(0.31, 21), 0.85], [DAY_CLOUD, 0.95, row(0.5, 34), 0.7], [SMALL, 0.6, row(0.68, 46), 0.6]].map(([mask, at, y, solid]) => ({
    img: layer((mask[0].length + 2) * cell, (mask.length + 2) * cell, c => {
      const isEdge = (i, r) => [[i - 1, r], [i + 1, r], [i, r - 1], [i, r + 1]].some(([a, b]) => (mask[b]?.[a] ?? '.') === '.')
      // khe giữa các ô trong hơn ô, để lộ màu trời như ảnh mẫu
      c.globalAlpha = solid * 0.55
      stamp(c, mask, cell, cell, cell, 0, (p, i, r) => (isEdge(i, r) ? '#cfe4f5' : '#e6f3fd'))
      c.globalAlpha = solid * 0.85
      stamp(c, mask, cell, cell, cell, Math.max(1, Math.round(cell / 7)), (p, i, r) => (isEdge(i, r) ? '#d3e6f4' : '#fafdff'))
    }),
    at,
    y,
  }))
}
// đồng hồ chung nên mây bay liền mạch qua mọi cảnh
function drawDayClouds(g) {
  const ms = isStill ? 0 : performance.now()
  const road = W + cell * 26
  for (const c of clouds.slice(1)) g.drawImage(c.img, ((c.at * road + (ms * cell) / 2200) % road) - cell * 26, c.y)
}
function drawSun(g, big) {
  const x = W - cell * 10
  const cloud = clouds[0]
  const cx = x - cell * 17 + (isStill ? 0 : Math.sin(performance.now() / 7000) * cell * 2.5)
  g.drawImage(cloud.img, cx, cloud.y)
  g.drawImage(moon, x - (moon.width * big) / 2, cell * 10 - (moon.height * big) / 2, moon.width * big, moon.height * big)
  g.globalAlpha = 0.28 // mây hơi lộ qua mặt trời
  g.drawImage(cloud.img, cx, cloud.y)
  g.globalAlpha = 1
}

function drawStars(g) {
  const ms = isStill ? 0 : performance.now() // đồng hồ chung nên sao sáng liền mạch khi đổi cảnh
  for (const s of stars) {
    if (isDay && !s.isBig) continue // ban ngày chỉ giữ vài đốm nắng lấp lánh
    const light = 0.5 + 0.5 * Math.sin(ms / s.pace + s.phase)
    g.globalAlpha = 0.35 + 0.65 * light
    g.fillStyle = s.color
    g.fillRect(s.x, s.y, s.s, s.s)
    if (s.isBig) {
      g.globalAlpha = 0.6 * light
      g.fillRect(s.x - s.s, s.y, s.s * 3, s.s)
      g.fillRect(s.x, s.y - s.s, s.s, s.s * 3)
    }
  }
  g.globalAlpha = 1
}

function drawRays(g, scale) {
  g.save()
  g.translate(W - cell * 10, cell * 10)
  g.rotate(isStill ? 0 : performance.now() / 45000) // đồng hồ chung nên tia nắng không giật khi đổi cảnh
  g.scale(scale, scale)
  g.drawImage(rays, -rays.width / 2, -rays.height / 2)
  g.restore()
}

// Codex làm xong: mặt trời ở lại, nắng tỏa rộng và sáng dần, hoa rơi nhẹ
function drawSunshine(g, ms) {
  const t = Math.min(1, ms / 3200)
  const shine = t * t * (3 - 2 * t)
  g.drawImage(night, 0, 0)
  g.globalAlpha = shine * (0.85 + 0.15 * Math.sin(ms / 1300))
  g.drawImage(warm, 0, 0)
  g.globalAlpha = 1
  drawRays(g, 1 + shine * 0.9)
  drawStars(g)
  drawDayClouds(g)
  drawSun(g, 1 + shine * (0.16 + 0.03 * Math.sin(ms / 650)))
  for (let i = 0; i < 12; i += 1) {
    const k = (ms / 13000 + i / 12) % 1
    const img = blooms[i % 7]
    const size = 0.45 + noise(i, 31) * 0.3
    g.save()
    g.globalAlpha = shine * Math.min(1, k * 8, (1 - k) * 8)
    g.translate(noise(i, 21) * W + Math.sin(k * 8 + i) * cell * 2, k * floor)
    g.rotate(Math.sin(k * 10 + i) * 0.5)
    g.drawImage(img, (-img.width * size) / 2, (-img.height * size) / 2, img.width * size, img.height * size)
    g.restore()
  }
}

// trăng và mây đêm có ở mọi cảnh, dùng đồng hồ chung nên đứng yên chỗ khi đổi cảnh
function drawMoonAndClouds(g) {
  const ms = isStill ? 0 : performance.now()
  const drift = c => g.drawImage(c.img, ((c.x + ms * c.speed + c.img.width) % (W + c.img.width)) - c.img.width, c.y)
  drift(clouds[0])
  drift(clouds[1])
  g.drawImage(moon, W - cell * 30, -cell * 10)
  drift(clouds[2])
}

function drawSky(g, ms) {
  g.drawImage(night, 0, 0)
  if (isDay) {
    drawRays(g, 1)
    drawStars(g)
    drawDayClouds(g)
    drawSun(g, 1)
    g.drawImage(plant, Math.round(W * 0.74), H - cell * 9.5)
    return
  }
  drawStars(g)
  drawMoonAndClouds(g)
  g.drawImage(plant, Math.round(W * 0.62), floor - cell * 7)
}

// lúc rảnh: đêm yên, nhân vật ngủ thở nhẹ, chữ z bay lên
function drawRest(g, ms) {
  g.drawImage(night, 0, 0)
  drawStars(g)
  if (isDay) {
    drawDayClouds(g)
    g.drawImage(grass, 0, 0)
  } else drawMoonAndClouds(g)
  const breath = 1 + 0.035 * Math.sin(ms / 900)
  const w = sleeper.width, h = sleeper.height * breath
  const left = Math.round((W - w) / 2)
  g.drawImage(sleeper, left, floor - h, w, h)
  for (let i = 0; i < 3; i += 1) {
    const t = isStill ? 0.2 + i * 0.25 : (ms / 4800 + i / 3) % 1
    g.globalAlpha = Math.sin(Math.PI * t) * 0.9
    stamp(g, ZED, left + w * 0.86 + t * cell * 5 + Math.sin(t * 7) * cell * 0.5, floor - h - cell - t * cell * 9, cell * (0.3 + t * 0.35), 0, () => (isDay ? '#5577b8' : '#cfd8ff'))
  }
  g.globalAlpha = 1
}

// từng ô trời mờ dần rồi mất, để lại một đốm sao tắt dần; lộ ra cảnh phía sau
function melt(g, ms, gone) {
  const c = cover.getContext('2d')
  drawSky(c, ms)
  c.globalCompositeOperation = 'destination-out'
  const size = Math.round(cell * 1.5)
  const glints = []
  for (let y = 0; y * size < H; y += 1) for (let x = 0; x * size < W; x += 1) {
    const t = (gone * 1.3 - noise(x, y) * 0.75 - ((y * size) / H) * 0.25) / 0.3
    if (t <= 0) continue
    c.globalAlpha = Math.min(1, t)
    c.fillRect(x * size, y * size, size, size)
    if (t < 1 && noise(x + 5, y + 9) < 0.35) glints.push([x, y, Math.sin(Math.PI * t)])
  }
  c.globalAlpha = 1
  c.globalCompositeOperation = 'source-over'
  g.drawImage(cover, 0, 0)
  g.fillStyle = isDay ? '#ffffff' : '#eef1ff'
  for (const [x, y, light] of glints) {
    g.globalAlpha = light
    const s = size * 0.3 * light
    g.fillRect((x + 0.5) * size - s / 2, (y + 0.5) * size - s / 2, s, s)
  }
  g.globalAlpha = 1
}

const LOOP = 7200
const BURSTS = Array.from({ length: 10 }, (_, i) => ({
  x: (i % 2 ? 0.56 : 0.1) + noise(i, 1) * 0.34,
  y: 0.12 + noise(i, 2) * 0.3,
  size: 6 + noise(i, 4) * 4,
  at: (i * LOOP) / 10,
  colors: [COLORS[i % 7], COLORS[(i * 3 + 2) % 7]],
}))
function drawBurst(g, b, age) {
  const dot = Math.max(2, cell * 0.45)
  const bx = b.x * W, by = b.y * H
  if (age < 700) {
    const rise = 1 - (1 - age / 700) ** 2
    g.fillStyle = isDay ? '#f59f00' : '#ffe0a8'
    for (let k = 0; k < 4; k += 1) {
      g.globalAlpha = 1 - k * 0.25
      g.fillRect(bx, floor - (floor - by) * rise + k * dot * 1.4, dot * 0.8, dot)
    }
  } else {
    // mỗi tia kéo theo đuôi mờ dần
    for (let k = 3; k >= 0; k -= 1) {
      const t = (age - 700 - k * 55) / 2100
      if (t <= 0 || t >= 1) continue
      const r = b.size * cell * (1 - Math.exp(-t * 4.5))
      const s = dot * (1 - k * 0.17) * (1 - t * 0.35)
      g.globalAlpha = (1 - t) ** 1.2 * (1 - k * 0.25)
      for (let j = 0; j < 24; j += 1) {
        const isInner = j >= 16
        const a = (Math.PI * 2 * j) / (isInner ? 8 : 16) + (isInner ? 0.2 : 0)
        const far = isInner ? r * 0.5 : r
        g.fillStyle = b.colors[isInner ? 1 : 0]
        g.fillRect(bx + Math.cos(a) * far - s / 2, by + Math.sin(a) * far + t * t * cell * 4 - s / 2, s, s)
      }
    }
  }
  g.globalAlpha = 1
}
function drawFireworks(g, ms) {
  g.drawImage(night, 0, 0)
  drawStars(g)
  drawMoonAndClouds(g)
  for (const b of BURSTS) if (ms >= b.at) drawBurst(g, b, (ms - b.at) % LOOP)
  for (let i = 0; i < 10; i += 1) {
    const t = (ms / 9000 + i / 10) % 1
    g.fillStyle = COLORS[i % 7]
    g.globalAlpha = Math.min(1, t * 8, (1 - t) * 8)
    g.fillRect(noise(i, 21) * W + Math.sin(t * 9 + i) * cell * 1.5, t * floor, cell * (0.35 + 0.3 * Math.abs(Math.sin(t * 20 + i))), cell * 0.45)
  }
  g.globalAlpha = 1
}
function drawParty(g, ms) {
  if (isDay) drawSunshine(g, ms)
  else drawFireworks(g, ms)
  g.drawImage(garden, 0, 0)
  // nhân vật nhảy thẳng lên xuống, hơi nhún lúc chạm đất
  const beat = isStill ? 0 : (ms % 1100) / 1100
  const t = Math.max(0, (beat - 0.2) / 0.8)
  const high = 4 * t * (1 - t)
  const squash = beat < 0.2 ? 1 - 0.1 * Math.sin((Math.PI * beat) / 0.2) : 1
  const w = hero.width, h = hero.height * squash
  const left = Math.round((W - w) / 2)
  g.fillStyle = isDay ? 'rgba(30,70,40,.35)' : 'rgba(0,0,0,.35)'
  g.fillRect(left + w * (0.14 + high * 0.12), floor + cell * 0.25, w * (0.72 - high * 0.24), cell * 0.5)
  g.drawImage(hero, left, floor - h - high * heroSize * 4, w, h)
}

const TEXT = {
  rest: `${NAME} đang rảnh`,
  sky: `${NAME} đang làm…`,
  ask: `${NAME} đang chờ bạn trả lời`,
  party: isDay ? 'Chúc mừng bạn đã hoàn thành!' : `✦ ${NAME} làm xong rồi, chúc mừng bạn! ✦`,
}
let scene = 'rest' // rest | sky | out | party
let since = 0
let skyAt = 0
let isGood = false
let last = 0
let frame = 0
// lúc Codex báo xong, dòng chữ ở dưới đổi thành bảng chúc mừng nhiều màu
function tell(text) {
  say.textContent = text
  say.className = isDay && text === TEXT.party ? 'cheer' : ''
}
function go(next) {
  scene = next
  since = performance.now()
  if (next === 'sky') skyAt = since
  last = 0
  cancelAnimationFrame(frame)
  paint(since)
}
function paint(now) {
  const ms = isStill ? 3000 : Math.max(0, now - since)
  if (scene === 'out' && now - since >= OUT_MS) {
    scene = isGood ? 'party' : 'rest' // giữ nguyên since để cảnh phía sau chạy tiếp, không giật
    last = 0
    tell(TEXT[scene])
  }
  if (last === 0 || now - last >= FRAME_MS[scene]) {
    last = now
    if (scene === 'sky') drawSky(screen, ms)
    else {
      const behind = scene === 'party' || (scene === 'out' && isGood) ? drawParty : drawRest
      behind(screen, ms)
      if (scene === 'out') {
        const k = Math.min(1, Math.max(0, (now - since) / OUT_MS))
        melt(screen, isStill ? 3000 : now - skyAt, k * k * (3 - 2 * k))
      }
    }
  }
  if (!isStill || scene === 'out') frame = requestAnimationFrame(paint)
}

// chỉ nghe đúng agent của panel này trong workspace đang mở
let known = new Set()
// trạng thái của riêng agent: Orca vẫn ghi "working" khi agent đã xong mà còn lệnh chạy nền (vd. npm run dev)
const own = new Map()
let asked = 0
async function refresh(event) {
  if (event) own.set(event.terminalId, event.mainAgent?.state ?? event.state)
  const turn = ++asked
  let agents
  try {
    ;({ agents } = await orca.host.call('agents.list', {}))
  } catch (error) {
    tell(`Không đọc được trạng thái ${NAME}: ${error.message}`)
    return
  }
  if (turn !== asked) return // đã có lần hỏi mới hơn
  const mine = agents.filter(a => a.agent === AGENT).map(a => (a.state === 'working' && own.get(a.terminalId) === 'done' ? { ...a, state: 'done' } : a))
  const isMine = event && (mine.some(a => a.terminalId === event.terminalId) || known.has(event.terminalId))
  known = new Set(mine.map(a => a.terminalId))
  const isAsking = mine.some(a => a.state === 'blocked' || a.state === 'waiting')
  if (isAsking || mine.some(a => a.state === 'working')) {
    tell(isAsking ? TEXT.ask : TEXT.sky)
    if (scene !== 'sky') go('sky')
  } else if (scene === 'sky') {
    // đổi workspace hay đóng terminal thì không ăn mừng; chỉ khi agent báo xong và không lỗi, không bị dừng
    const outcome = event?.mainAgent?.outcome ?? 'success'
    isGood = Boolean(isMine) && own.get(event.terminalId) === 'done' && (outcome === 'success' || outcome === 'unconfirmed')
    tell('')
    go('out')
  } else if (!event && scene === 'party') {
    tell(TEXT.rest)
    go('rest')
  } else if (scene === 'rest') tell(TEXT.rest)
}

build()
go('rest')
const redraw = () => {
  build()
  last = 0
  cancelAnimationFrame(frame)
  paint(performance.now())
}
addEventListener('resize', redraw)
if (isDay) {
  face.onload = redraw
  face.src = './codex.png'
}
let here
orca.on('agent.status.changed', event => void refresh(event))
orca.on('workspace.changed', ({ context }) => {
  const isMoved = context?.workspaceId !== here
  here = context?.workspaceId
  if (isMoved) void refresh()
})
void refresh()
