import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ThemeSetArgs, Timer } from 'claude-code'

import type { Stage } from '../types'
import { makeColors } from './make-colors.js'
import { CLOUD_BIG, CLOUD_SMALL, PARTY_OUT_MS, PLANT, ROWS, SKY_OUT_MS, drawStage } from './scene'

// ---------------------------------------------------------------------------
// Màu: đêm pixel — nền xanh navy, chữ sáng, điểm nhấn cam của Claude (giống ảnh mẫu)
// ---------------------------------------------------------------------------
const { theme, problems } = makeColors({
  label: 'Pixel night',
  only: 'dark',
  roles: { accent: '#d97757', danger: '#e0675a', success: '#6fbf7a', warning: '#e0b25a', pro: '#9d8cf0' },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#161b42',
        'surface-1': '#1b2150',
        'surface-2': '#20275a',
        'surface-3': '#252d62',
        'text-primary': '#eceefb',
        'text-secondary': '#c7cbe8',
        'text-muted': '#9ea4cc',
      },
    },
  },
})

// ---------------------------------------------------------------------------
// Cảnh nền (desktop / mobile): trời đêm pixel — trăng khuyết bằng ô vuông có quầng sáng,
// mây pixel trôi rất chậm, sao nhấp nháy nhẹ, cây pixel góc dưới. Dựng một lần thành chuỗi SVG.
// Chuyển động chậm, mềm (ease-in-out, chu kỳ dài) để mượt và không nháy.
// ---------------------------------------------------------------------------
// gộp các ô của một mẫu thành một path duy nhất (ngắn, nhẹ)
const pixels = (mask: readonly string[], x0: number, y0: number, cell: number, size: number, on = '#') =>
  mask
    .flatMap((row, y) => [...row].map((p, x) => (p === on ? `M${x0 + x * cell} ${y0 + y * cell}h${size}v${size}h-${size}z` : '')))
    .join('')

// trăng: hình tròn bán kính 6 ô; phần sáng = khuyết bên phải trên, phần tối là đĩa xám
const MOON: string[] = []
for (let y = -6; y <= 6; y += 1) {
  let row = ''
  for (let x = -6; x <= 6; x += 1) {
    const inDisc = x * x + y * y <= 40
    const lit = inDisc && (x + 2.4) ** 2 + (y - 1.6) ** 2 > 28
    row += !inDisc ? '.' : lit ? 'L' : 'D'
  }
  MOON.push(row)
}

// sao: vị trí cố định (giả ngẫu nhiên), chia 4 nhóm nhấp nháy lệch nhịp
let seed = 7
const rand = () => {
  seed = (seed * 16807) % 2147483647

  return seed / 2147483647
}
const STAR_GROUPS = ['', '', '', '']
for (let i = 0; i < 90; i += 1) {
  const x = Math.round(rand() * 1600)
  const y = Math.round(rand() * 900)
  const s = rand() < 0.15 ? 4 : rand() < 0.5 ? 3 : 2
  STAR_GROUPS[i % 4] += `M${x} ${y}h${s}v${s}h-${s}z`
}


const SCENE =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">` +
  `<style>` +
  `.cl{animation:drift linear infinite}` +
  `.a{animation-duration:420s;animation-delay:-210s}.b{animation-duration:520s;animation-delay:-260s}` +
  `.c{animation-duration:640s;animation-delay:-320s}` +
  `@keyframes drift{from{transform:translateX(-1100px)}to{transform:translateX(1100px)}}` +
  `.st{animation:tw ease-in-out infinite}.s0{animation-duration:6s}.s1{animation-duration:8s;animation-delay:-2s}` +
  `.s2{animation-duration:10s;animation-delay:-5s}.s3{animation-duration:7s;animation-delay:-3s}` +
  `@keyframes tw{0%,100%{opacity:.95}50%{opacity:.3}}` +
  `.moon{animation:bob 14s ease-in-out infinite alternate}` +
  `@keyframes bob{from{transform:translateY(0)}to{transform:translateY(-10px)}}` +
  `.glow{animation:pulse 12s ease-in-out infinite alternate}` +
  `@keyframes pulse{from{opacity:.75}to{opacity:1}}` +
  `</style>` +
  `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">` +
  `<stop offset="0" stop-color="#151a3f"/><stop offset=".7" stop-color="#1c2352"/><stop offset="1" stop-color="#1a2049"/></linearGradient>` +
  `<radialGradient id="halo" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#b9bde6" stop-opacity=".38"/>` +
  `<stop offset=".45" stop-color="#7d84c4" stop-opacity=".14"/><stop offset="1" stop-color="#4b528f" stop-opacity="0"/></radialGradient></defs>` +
  `<rect width="1600" height="1000" fill="url(#sky)"/>` +
  STAR_GROUPS.map((d, i) => `<path class="st s${i}" d="${d}" fill="#e8eaff"/>`).join('') +
  // quầng sáng + trăng góc phải trên
  `<circle class="glow" cx="1205" cy="200" r="330" fill="url(#halo)"/>` +
  `<g class="moon"><path d="${pixels(MOON, 1102, 97, 16, 14, 'D')}" fill="#7f84ad"/>` +
  `<path d="${pixels(MOON, 1102, 97, 16, 14, 'L')}" fill="#f4e7b8"/></g>` +
  // mây pixel: một đám che chân trăng, một đám bên trái, một đám nhỏ giữa
  `<g class="cl a"><path d="${pixels(CLOUD_BIG, 980, 196, 16, 14)}" fill="#353d7a"/></g>` +
  `<g class="cl b"><path d="${pixels(CLOUD_BIG, 140, 300, 16, 14)}" fill="#2e3670" opacity=".85"/></g>` +
  `<g class="cl c"><path d="${pixels(CLOUD_SMALL, 640, 470, 16, 14)}" fill="#2a3168" opacity=".7"/></g>` +
  // chân trời tối hơn + cây pixel góc phải dưới
  `<rect y="880" width="1600" height="120" fill="#13183a" opacity=".55"/>` +
  `<path d="${pixels(PLANT, 1140, 864, 17, 15)}" fill="#8a8fae"/>` +
  `</svg>`

const LOOK: ThemeSetArgs = { colors: theme, backdrop: { scene: 'sky-garden' } }

// ---------------------------------------------------------------------------
// Hai cảnh trên ô nhập: trời đêm lúc Claude làm, pháo hoa lúc làm xong (hình vẽ ở scene.ts).
// $.state chỉ đổi khi chuyển cảnh. Từng khung hình thì gửi thẳng vào Raster bằng $.ui.blit,
// engine không phải dựng lại giao diện nên không giật. Tắt / bật cảnh trời bằng /sky.
// ---------------------------------------------------------------------------
const IDLE: Stage = { sky: null, party: null, shrink: 0 }
const stage = atom({ plugin: 'sky-garden', key: 'stage' } as const, IDLE)
const isHidden = atom({ plugin: 'sky-garden', key: 'isHidden' } as const, false)

const SKY_MS = 200 // trời đêm: 5 khung/giây là đủ cho mây trôi chậm và sao sáng dần
const FAST_MS = 66 // nhảy, pháo hoa, lúc tan: 15 khung/giây
const HOLD_MS = 800 // gửi tin rồi: giữ chỗ một nhịp chờ cảnh trời của lượt mới, khỏi đóng vào mở ra
const SHRINK = 3 // số dòng thu lại mỗi nhịp khi đóng hẳn

let live: Stage = IDLE // bản sao của stage để mỗi nhịp khỏi phải hỏi lại host
let hidden = false
let site: { requestId: string; columns: number; rows: number } | undefined // Raster đang hiện
let hasTextSite = false // có surface không có Raster (desktop / mobile) đang vẽ màn ăn mừng
let lastCells = ''
let isDone = false // lượt vừa rồi trả lời xong, không bị dừng hay lỗi
let timer: Timer | undefined
let timerMs = 0
let isBusy = false

const encode = (cells: Uint32Array) => (new Uint8Array(cells.buffer) as Uint8Array & { toBase64: () => string }).toBase64()

// chỉ một timer tại một thời điểm, nhịp theo cảnh đang có; không có gì để vẽ thì dừng hẳn
function run($: EngineInterface) {
  const isShown = live.party !== null || live.shrink > 0 || (live.sky !== null && (!hidden || live.sky.out !== null))
  const ms = !isShown ? 0 : live.party === null && live.shrink === 0 && live.sky?.out === null ? SKY_MS : FAST_MS

  if (ms === timerMs) return
  timer?.cancel()
  timer = ms === 0 ? undefined : $.clock.every(ms, () => void tick($).catch(() => {}))
  timerMs = ms
}

async function show($: EngineInterface, next: Stage) {
  live = next
  run($)
  await update($, stage, () => next)
}

async function tick($: EngineInterface) {
  if (isBusy) return // khung trước chưa xong thì bỏ khung này, không để dồn lại
  isBusy = true
  try {
    const now = await $.clock.now()
    const { sky, party, shrink } = live

    if (shrink > 0) return await show($, shrink + SHRINK < ROWS ? { ...IDLE, shrink: shrink + SHRINK } : IDLE)
    if (sky !== null && sky.out !== null && (hidden || now - sky.out >= SKY_OUT_MS)) {
      return await show($, isDone ? { ...IDLE, party: { at: now, out: null } } : hidden ? IDLE : { ...IDLE, shrink: SHRINK })
    }
    if (party !== null && party.out !== null && now - party.out >= PARTY_OUT_MS + HOLD_MS) {
      return await show($, { ...IDLE, shrink: SHRINK })
    }
    if (hasTextSite && party !== null) $.ui.invalidate('ui.render')
    if (site === undefined) return
    const { requestId, columns, rows } = site
    const cells = encode(drawStage(live, hidden, columns, rows, now))
    if (cells === lastCells) return
    lastCells = cells
    // bị từ chối (vừa đổi kích thước, chưa hiện) thì thôi: lần vẽ lại sẽ có khung đúng
    const result = await $.ui.blit({ requestId, key: 'stage', columns, rows, cells })
    if ('deny' in result) lastCells = ''
  } finally {
    isBusy = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const unpainted = problems.find(line => line.startsWith("Desktop won't paint"))

    if (unpainted !== undefined) {
      $.ui.log(unpainted)
    }
    try {
      await $.theme.set(LOOK)
    } catch (error) {
      $.ui.log(String(error))
    }
    await $.command.register({ name: 'sky', description: 'Bật / tắt cảnh bầu trời phía trên ô nhập' })
    hidden = await read($, isHidden)
    // mod vừa nạp lại giữa chừng: timer cũ đã mất nên xoá cảnh còn dở, tránh kẹt trên màn hình
    if (timer === undefined) {
      await show($, IDLE)
    }

    return next(e)
  })

  on('command.run', { command: 'sky' }, async $ => {
    hidden = await update($, isHidden, h => !h)
    run($)

    return { text: hidden ? 'Đã tắt cảnh bầu trời. Gõ /sky để bật lại.' : 'Đã bật cảnh bầu trời.' }
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') {
      return next(e)
    }
    const { Svg } = $.ui.resolve(e)

    return <Svg source={SCENE} alt="Trời đêm pixel: trăng khuyết, mây pixel trôi chậm, sao nhấp nháy" />
  })

  // lượt chính bắt đầu (không phải agent con) → cảnh trời hiện đủ ngay, không hiệu ứng; màn ăn mừng nhường chỗ luôn
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      isDone = false
      await show($, { ...IDLE, sky: { at: await $.clock.now(), out: null } })
    }

    return next(e)
  })

  // lượt chính kết thúc → cảnh trời tan dần; chỉ bắn pháo hoa khi Claude trả lời xong (không bị dừng, không lỗi)
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)

    if (e.agentId === undefined && live.sky !== null) {
      isDone = e.reason === 'answer'
      await show($, { ...live, sky: { at: live.sky.at, out: await $.clock.now() } })
    }

    return result
  })

  // người dùng gửi tin mới → màn ăn mừng bắt đầu tan (không chờ hiệu ứng, tin đi ngay)
  on('prompt.submit', async ($, e, next) => {
    try {
      if (live.party !== null && live.party.out === null) {
        await show($, { ...live, party: { at: live.party.at, out: await $.clock.now() } })
      }
    } catch (error) {
      $.ui.log(String(error)) // lỗi ở đây không được chặn lời người dùng
    }

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, stage)
    const isOff = await read($, isHidden)

    if (e.surface === 'terminal') {
      const rows = Math.min(ROWS, e.props.maxRows) - s.shrink
      const isEmpty = s.party === null && s.shrink === 0 && (s.sky === null || isOff)

      if (e.props.hasSurvey || isEmpty || rows < 1 || e.props.maxRows < 5) {
        site = undefined

        return next(e)
      }
      const { Raster } = $.ui.resolve(e)
      const columns = Math.max(1, Math.min(512, e.props.bodyColumns))
      const cells = encode(drawStage(s, isOff, columns, rows, await $.clock.now()))
      site = { requestId: e.requestId, columns, rows }
      lastCells = cells

      return <Raster key="stage" columns={columns} rows={rows} cells={cells} />
    }

    // desktop / mobile: nền theme đã có trời đêm, ở đây chỉ vẽ màn ăn mừng bằng chữ màu
    hasTextSite = s.party !== null
    if (e.props.hasSurvey || s.party === null) {
      return next(e)
    }
    const { Box, Text } = $.ui.resolve(e)
    const columns = Math.min(64, e.props.bodyColumns)
    const cells = drawStage({ ...s, sky: null }, true, columns, ROWS, await $.clock.now())

    return (
      <Box flexDirection="column" alignItems="center" mono>
        {Array.from({ length: ROWS }, (_, y) => (
          <Text key={`r${y}`}>
            {segments(cells.subarray(y * columns * 3, (y + 1) * columns * 3)).map((p, i) => (
              <Text key={`s${i}`} color={p.c} backgroundColor={p.bg}>{p.ch}</Text>
            ))}
          </Text>
        ))}
      </Box>
    )
  })
}

// gộp các ô liền nhau cùng màu thành một đoạn chữ
function segments(row: Uint32Array) {
  const hex = (c = 0) => (c > 0xffffff ? undefined : `#${c.toString(16).padStart(6, '0')}`)
  const out: { ch: string; c: string | undefined; bg: string | undefined }[] = []

  for (let i = 0; i < row.length; i += 3) {
    const [ch, c, bg] = [String.fromCharCode(row[i] ?? 32), hex(row[i + 1]), hex(row[i + 2])]
    const last = out[out.length - 1]
    if (last !== undefined && last.c === c && last.bg === bg) last.ch += ch
    else out.push({ ch, c, bg })
  }

  return out
}
