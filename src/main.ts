import '@fontsource/barlow-condensed/latin-600.css'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './style.css'
import {
  ArrowLeft,
  ChevronRight,
  ChevronsRight,
  BookOpen,
  Fullscreen,
  Minimize,
  Volume2,
  VolumeX,
  Settings,
  X,
  Hexagon,
  Users,
  Crosshair,
  Radio,
  Copy,
  MapPin,
  Keyboard,
  Smartphone,
} from 'lucide'
import { $, icon, settings, save, touch, cleanRoom, titleOf } from './common'
import { sound } from './audio'
import { FRAMES, type Frame } from './game/types'

const app = $('#app')
const buttons = [
  ['single', 'ソロプレイ', 'SOLO', Crosshair],
  ['multi', 'マルチプレイ', 'MULTIPLAYER', Users],
  ['hangar', '機体選択', 'HANGAR', Hexagon],
  ['guide', '操作方法', 'CONTROLS', BookOpen],
] as const
app.innerHTML = `
<main id="title">
<div class="art"></div><div class="ash" aria-hidden="true"></div>
<header>
  <div class="connection"><a class="portal-link" href="/portal" aria-label="ポータルに戻る">${icon(ArrowLeft, 16)} PORTAL</a><i></i><span id="network">CONNECTING</span></div>
  <div class="tools">
    <button id="sound" aria-label="サウンド"></button>
    <button id="fullscreen" aria-label="全画面" title="全画面">${icon(Fullscreen)}</button>
    <button id="settings" aria-label="設定" title="設定">${icon(Settings)}</button>
  </div>
</header>
<section id="command">
  <h1><img src="/wordmark.svg" alt="COLLAPSE"><span><b></b>コラプス<b></b></span></h1>
  <nav aria-label="メインメニュー">${buttons
    .map(
      ([id, jp, en, i], idx) => `<button id="${id}" class="menu${idx === 0 ? ' selected' : ''}">
   ${icon(i)}<strong>${jp}</strong><small>${en}</small>${icon(ChevronsRight, 18)}
  </button>`,
    )
    .join('')}</nav>
</section>
<aside class="zone"><div><small>BATTLE ZONE &nbsp; / &nbsp; 01</small><strong>東京・押上</strong></div>${icon(MapPin, 28)}</aside>
<footer><section>${touch ? icon(Smartphone, 17) + 'タップで選択' : '<kbd>↑</kbd><kbd>↓</kbd> 選択　 <kbd>ENTER</kbd> 決定'}</section><span>VER. 1.0.0</span></footer>
</main>
<div id="stage" hidden></div>
<dialog id="panel"></dialog>
<div id="loading" hidden><div><label>COLLAPSE</label><b></b><span>戦闘区域をロード中</span></div></div>
`
for (let i = 0; i < 28; i++) {
  const e = document.createElement('i')
  e.style.cssText = `left:${Math.random() * 110}%;animation-duration:${6 + Math.random() * 10}s;animation-delay:-${Math.random() * 16}s;--r:${Math.random() * 3 + 1}px`
  $('.ash').append(e)
}
const title = $('#title'),
  stage = $('#stage'),
  panel = $<HTMLDialogElement>('#panel'),
  loading = $('#loading')
let disposePanel: (() => void) | undefined
let selection = 0,
  focusButton: HTMLElement | undefined
function select(i: number) {
  if (i !== selection) sound.click()
  selection = (i + buttons.length) % buttons.length
  document.querySelectorAll('.menu').forEach((el, j) => el.classList.toggle('selected', j === selection))
}
buttons.forEach(([id], i) => {
  const el = $('#' + id)
  el.onpointerenter = (ev) => {
    if (ev.pointerType === 'mouse') select(i)
  }
  el.onfocus = () => select(i)
})
function dismiss() {
  disposePanel?.()
  disposePanel = undefined
  if (panel.open) panel.close()
  panel.innerHTML = ''
  focusButton?.focus({ preventScroll: true })
}
function dialog(label: string, sub: string, content: string, wide = false) {
  if (panel.open) dismiss()
  focusButton = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
  panel.className = wide ? 'wide' : ''
  panel.innerHTML = `<div class="panelTop"><div><h2>${label}</h2><small>${sub}</small></div><button id="close" aria-label="閉じる">${icon(X)}</button></div><div class="panelBody">${content}</div>`
  panel.setAttribute('aria-label', label)
  $('#close').onclick = dismiss
  panel.showModal()
}
panel.oncancel = (e) => {
  e.preventDefault()
  dismiss()
}
panel.onclick = (e) => {
  if (e.target === panel) {
    const r = panel.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dismiss()
  }
}
document.addEventListener('pointerdown', () => sound.enable(), { passive: true })
document.addEventListener(
  'click',
  (e) => {
    if ((e.target as Element).closest('button')) sound.click()
  },
  { capture: true },
)
document.addEventListener('keydown', (e) => {
  if (title.hidden || panel.open || !loading.hidden) return
  sound.enable()
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    select(selection + (e.key === 'ArrowDown' ? 1 : -1))
    $('#' + buttons[selection][0]).focus()
  } else if (e.key === 'Enter' && !document.activeElement?.matches('button,a'))
    $('#' + buttons[selection][0]).click()
  else if (e.key === 'Escape') $('#settings').click()
})
async function health() {
  const el = $('#network')
  try {
    const res = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (res.status === 401) {
      location.replace('/login?next=' + encodeURIComponent('/' + location.search))
      return false
    }
    if (!res.ok || !res.headers.get('Content-Type')?.includes('json')) throw Error()
    el.textContent = 'SYSTEM ONLINE'
    el.parentElement!.className = 'connection online'
    return true
  } catch {
    el.textContent = 'OFFLINE'
    el.parentElement!.className = 'connection'
    return false
  }
}
void health()
window.addEventListener('pageshow', (e) => {
  if (e.persisted) void health()
})
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void health()
})
window.setInterval(() => {
  if (!document.hidden && !stage.hidden && !stage.querySelector('#hud[data-players]:not([data-players="1"])'))
    void health()
}, 30000)
window.addEventListener('online', health)
window.addEventListener('offline', health)
let volumeBeforeMute = settings.volume || 55
function setSound() {
  sound.update()
  save()
  const el = $('#sound')
  el.innerHTML = icon(settings.volume > 0 ? Volume2 : VolumeX)
  el.title = settings.volume ? '消音' : 'サウンドを有効にする'
  el.setAttribute('aria-label', el.title)
}
setSound()
$('#sound').onclick = () => {
  if (settings.volume) volumeBeforeMute = settings.volume
  settings.volume = settings.volume ? 0 : volumeBeforeMute
  setSound()
  if (settings.volume) sound.confirm()
}
if (!document.fullscreenEnabled) $('#fullscreen').hidden = true
$('#fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {}
}
document.onfullscreenchange = () =>
  ($('#fullscreen').innerHTML = icon(document.fullscreenElement ? Minimize : Fullscreen))
function nameField() {
  const el = $<HTMLInputElement>('#pilot')
  el.value = settings.name
  el.onchange = () => {
    settings.name = el.value.trim().slice(0, 12) || settings.name
    el.value = settings.name
    save()
  }
}
const callSign =
  '<label class="row">コールサイン<input id="pilot" maxlength="12" autocomplete="off" spellcheck="false"></label>'
$('#settings').onclick = () => {
  dialog(
    '設定',
    'SYSTEM SETTINGS',
    `${callSign}
  <label class="row">音量<input type="range" min="0" max="100" id="volume" value="${settings.volume}"></label>
  <label class="row">視点の感度<input type="range" min="0.3" step=".1" max="2.5" id="sens" value="${settings.sensitivity}"></label>
  <label class="row">画質<select id="quality"><option value="auto">自動</option><option value="high">高画質</option><option value="low">軽量</option></select></label>
  <label class="row">自動ロックオン<input type="checkbox" id="assist" ${settings.assist ? 'checked' : ''}></label>
  <label class="row">画面の揺れ<input type="checkbox" id="shake" ${settings.shake ? 'checked' : ''}></label>
  <a class="notices" href="/THIRD_PARTY_NOTICES.txt" target="_blank" rel="noopener">クレジットとライセンス ↗</a>
  <button class="primary" id="ok">完了 ${icon(ChevronRight)}</button>`,
  )
  nameField()
  const quality = $<HTMLSelectElement>('#quality')
  quality.value = settings.quality
  quality.onchange = () => {
    settings.quality = quality.value as typeof settings.quality
    save()
  }
  for (const key of ['shake', 'assist'] as const) {
    const el = $<HTMLInputElement>('#' + key)
    el.onchange = () => {
      settings[key] = el.checked
      save()
    }
  }
  $('#volume').oninput = () => {
    settings.volume = +$<HTMLInputElement>('#volume').value
    setSound()
  }
  $('#sens').oninput = () => {
    settings.sensitivity = +$<HTMLInputElement>('#sens').value
    save()
  }
  $('#ok').onclick = dismiss
}
$('#guide').onclick = () => {
  const rows = [
    ['移動', 'W A S D', '左スティック'],
    ['視点・照準', 'マウス移動 / ドラッグ', '右側をスワイプ'],
    ['ブースト', 'Shift', 'スティックを外へ'],
    ['上昇・飛行', 'Space', '上昇を長押し'],
    ['連射', '左クリック / J', '射撃を長押し'],
    ['範囲パルス', '右クリック / K', 'パルス'],
    ['ブレード', 'E', '斬撃'],
    ['ロック切替', 'Q', '照準ボタン'],
    ['メニュー', 'Esc / P', '一時停止ボタン'],
  ]
  dialog(
    '操作方法',
    'PILOT MANUAL',
    `<p>3分間の個人戦。先に8機撃破、または時間切れ時に最多撃破で勝利。ビルを壊すと射線と移動経路が変わります。</p>
  <div class="guide"><b></b><b>${icon(Keyboard, 17)} PC</b><b>${icon(Smartphone, 16)} スマホ</b>${rows.map((r) => r.map((s) => '<span>' + s + '</span>').join('')).join('')}</div>
  <p>スマホでは左スティックを円の外まで倒すと加速します。上昇と加速はエネルギーを消費します。ボタンを離すと回復します。ロックを解除すると建物を直接狙えます。</p>`,
    true,
  )
}
$('#hangar').onclick = async () => {
  let frame = settings.frame
  dialog(
    '機体選択',
    'HANGAR',
    `<div class="hangar"><div id="model"><small>LOADING...</small></div><div id="stats"></div></div>
  <div class="frames">${FRAMES.map((f, i) => `<button data-frame="${i}">0${i + 1} / ${f.name}</button>`).join('')}</div>
  <button class="primary" id="equip">この機体を選択 ${icon(ChevronRight)}</button>`,
    true,
  )
  const target = $('#model')
  let preview: import('./view/preview').Preview | undefined
  function show(f: Frame) {
    frame = f
    const spec = FRAMES[f]
    $('#stats').innerHTML =
      `<small>FRAME / 0${f + 1}</small><h3>${spec.name}</h3><p>${titleOf[f]}</p>` +
      [
        ['耐久値', spec.hp, 4400],
        ['巡航速度', spec.speed, 58],
        ['ブースト', spec.boost, 145],
      ]
        .map(([l, n, m]) => `<label>${l}<em>${n}</em></label><meter min="0" max="${m}" value="${n}"></meter>`)
        .join('')
    document.querySelectorAll<HTMLButtonElement>('[data-frame]').forEach((b, i) => {
      b.classList.toggle('active', i === f)
      b.onclick = () => show(i as Frame)
    })
    preview?.change(frame)
  }
  show(frame)
  $('#equip').onclick = () => {
    settings.frame = frame
    save()
    dismiss()
    sound.confirm()
  }
  try {
    const { Preview } = await import('./view/preview')
    if (!target.isConnected) return
    preview = new Preview(target)
    preview.change(frame)
    disposePanel = () => preview?.dispose()
  } catch {
    target.textContent = '3D表示には WebGL 2 が必要です'
  }
}
function multiplayer(initial = '') {
  dialog(
    'マルチプレイ',
    'MULTIPLAYER',
    `
   ${callSign}<p>ポータルの利用者限定。最大6人の個人戦で、空き枠には AI 機が参加します。</p>
   <button class="primary" id="quick">${icon(Radio)} 共通ルームに出撃 ${icon(ChevronRight)}</button>
   <h4>フレンド対戦</h4>
   <div class="code"><input id="room" placeholder="ルームコード" maxlength="8" aria-label="ルームコード" autocomplete="off" spellcheck="false"><button id="generate">新規作成</button></div>
   <div class="code"><button id="invite">${icon(Copy, 16)} 招待リンク</button><button id="join">入室する ${icon(ChevronRight, 17)}</button></div>
   <p id="info" role="status">同じコードを入力すると合流できます。</p>`,
  )
  nameField()
  const room = $<HTMLInputElement>('#room'),
    info = $('#info')
  room.value = cleanRoom(initial)
  const check = () => {
    room.value = cleanRoom(room.value)
    const invalid = !room.value || room.value === 'PUBLIC'
    $<HTMLButtonElement>('#invite').disabled = $<HTMLButtonElement>('#join').disabled = invalid
    info.textContent = invalid
      ? '英数字で1〜8文字のコードを入力するか、新規作成してください。'
      : 'ポータルの利用者に招待リンクを共有してください。'
  }
  check()
  room.oninput = check
  $('#generate').onclick = () => {
    room.value = Array.from(
      crypto.getRandomValues(new Uint8Array(6)),
      (v) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[v % 31],
    ).join('')
    check()
  }
  $('#invite').onclick = async () => {
    const url = location.origin + '/?room=' + room.value
    try {
      await navigator.clipboard.writeText(url)
      info.textContent = '招待リンクをコピーしました'
    } catch {
      info.textContent = url
      info.style.userSelect = 'text'
    }
  }
  $('#join').onclick = () => launch(room.value)
  $('#quick').onclick = () => launch('PUBLIC')
  room.onkeydown = (e) => {
    if (e.key === 'Enter') $('#join').click()
  }
}
$('#multi').onclick = () => multiplayer()
$('#single').onclick = () => launch('')
const shared = cleanRoom(new URLSearchParams(location.search).get('room') || '')
if (shared) multiplayer(shared)
let ticket = 0
async function launch(room: string) {
  const id = ++ticket
  if (panel.open) dismiss()
  loading.hidden = false
  $('#loading span').textContent = room ? 'ルームに接続中  /  ' + room : '戦闘区域をロード中'
  sound.confirm()
  function leave(message?: string) {
    if (ticket !== id) return
    ticket++
    sound.drive(0, false)
    stage.replaceChildren()
    title.hidden = false
    stage.hidden = true
    loading.hidden = true
    if (message) {
      dialog(
        '出撃できませんでした',
        'SYSTEM NOTICE',
        '<p id="reason"></p><button class="primary" id="return">戻る</button>',
      )
      $('#reason').textContent = message
      $('#return').onclick = dismiss
    }
    void health()
  }
  try {
    if (!(await health())) {
      leave('ポータルとの接続を確認できません。通信状態をご確認ください。')
      return
    }
    const { start } = await import('./battle')
    if (id !== ticket) return
    stage.hidden = false
    title.hidden = true
    start(
      stage,
      room,
      () => {
        loading.hidden = true
        sound.boot()
      },
      leave,
    )
  } catch (e) {
    console.error(e)
    leave('ゲームの読み込みに失敗しました。WebGL 2 が使える環境と通信状態をご確認ください。')
  }
}
