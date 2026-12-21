#!/usr/bin/env node
/**
 * SabiEdu Automated Executive Pitch Recording Studio
 * Captures 1920x1080@25fps live browser scenes + Kenyan English voiceover + executive banners + synced captions.
 *
 * Usage:
 *   node scripts/pitch_studio/record_studio.mjs --export-manifest
 *   node scripts/pitch_studio/record_studio.mjs --pillar p01 [--force]
 *   node scripts/pitch_studio/record_studio.mjs --all [--force]
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { INTRO_CARD, OUTRO_CARD, PILLARS } from './storyboard.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORK_DIR = path.join(__dirname, 'work');
const AUDIO_DIR = path.join(WORK_DIR, 'audio');
const SCENES_DIR = path.join(WORK_DIR, 'scenes');
const OUT_DIR = path.resolve(__dirname, '..', '..', 'pitch_videos');
const MANIFEST_PATH = path.join(WORK_DIR, 'manifest.json');
const DURATIONS_PATH = path.join(AUDIO_DIR, 'durations.json');

const BASE_URL = process.env.SABIEDU_URL || 'http://localhost:5175';
const FPS = 25;
const WIDTH = 1920;
const HEIGHT = 1080;
const LEAD_IN_SEC = 0.35;
const TRAIL_OUT_SEC = 0.50;

fs.mkdirSync(WORK_DIR, { recursive: true });
fs.mkdirSync(AUDIO_DIR, { recursive: true });
fs.mkdirSync(SCENES_DIR, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

function parseArgs() {
  const argv = process.argv.slice(2);
  return {
    exportManifest: argv.includes('--export-manifest'),
    all: argv.includes('--all'),
    force: argv.includes('--force'),
    pillar: argv.includes('--pillar') ? argv[argv.indexOf('--pillar') + 1] : null,
  };
}

function findBrowserExecutable() {
  const localApp = process.env.LOCALAPPDATA || '';
  const candidates = [
    path.join(localApp, 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  // Fallback glob inside ms-playwright
  const pwRoot = path.join(localApp, 'ms-playwright');
  if (fs.existsSync(pwRoot)) {
    for (const dir of fs.readdirSync(pwRoot)) {
      if (dir.startsWith('chromium-')) {
        const exe = path.join(pwRoot, dir, 'chrome-win64', 'chrome.exe');
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  throw new Error('No Chromium/Chrome/Edge executable found on this machine.');
}

function buildManifest() {
  const scenes = [];
  scenes.push({ ...INTRO_CARD, pillarId: 'intro', pillarNum: 0, pillarShortTitle: 'Overview' });
  for (const p of PILLARS) {
    for (const sc of p.scenes) {
      scenes.push({
        ...sc,
        pillarId: p.id,
        pillarNum: p.num,
        pillarTitle: p.title,
        pillarShortTitle: p.shortTitle,
        pillarSubtitle: p.subtitle,
        pillarModules: p.modules,
      });
    }
  }
  scenes.push({ ...OUTRO_CARD, pillarId: 'outro', pillarNum: 9, pillarShortTitle: 'Closing' });
  return {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    totalModules: PILLARS.reduce((s, p) => s + p.modules.length, 0),
    pillars: PILLARS.map((p) => ({
      id: p.id,
      num: p.num,
      filename: p.filename,
      title: p.title,
      shortTitle: p.shortTitle,
      modules: p.modules,
      sceneIds: p.scenes.map((s) => s.id),
    })),
    scenes,
  };
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTitleCardHtml(scene) {
  const isClosing = scene.type === 'closing_card';
  const badge =
    scene.badge ||
    (scene.pillarNum >= 1 && scene.pillarNum <= 8
      ? `PILLAR ${String(scene.pillarNum).padStart(2, '0')} OF 08`
      : 'SABIEDU ERP');
  const title = scene.title || scene.pillarTitle;
  const subtitle = scene.subtitle || scene.pillarSubtitle;
  const modules = scene.modules || scene.pillarModules || [];

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1920px; height: 1080px; overflow: hidden;
    font-family: 'Segoe UI', 'Rubik', -apple-system, BlinkMacSystemFont, sans-serif;
    background: radial-gradient(circle at 18% 22%, #19488f 0%, #0b2248 48%, #061229 100%);
    color: #ffffff;
  }
  .grid-bg {
    position: absolute; inset: 0;
    background-image:
      linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px);
    background-size: 64px 64px;
    mask-image: radial-gradient(ellipse at center, black 35%, transparent 90%);
  }
  .glow-right {
    position: absolute; right: -160px; top: -160px; width: 760px; height: 760px;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(244, 203, 0, 0.14) 0%, transparent 70%);
  }
  .frame {
    position: relative; z-index: 2;
    width: 100%; height: 100%;
    padding: 88px 128px 170px 128px;
    display: flex; flex-direction: column; justify-content: space-between;
  }
  .topbar {
    display: flex; align-items: center; justify-content: space-between;
    animation: fadeDown 0.55s ease-out both;
  }
  .brand {
    display: flex; align-items: center; gap: 16px;
  }
  .brand-mark {
    width: 48px; height: 48px; border-radius: 12px;
    background: linear-gradient(135deg, #f4cb00 0%, #e0aa00 100%);
    color: #07152e; font-weight: 900; font-size: 24px;
    display: flex; align-items: center; justify-content: center;
    box-shadow: 0 10px 28px rgba(244, 203, 0, 0.28);
  }
  .brand-name {
    font-size: 26px; font-weight: 800; letter-spacing: 0.02em; color: #fff;
  }
  .brand-sub {
    font-size: 13px; letter-spacing: 0.14em; text-transform: uppercase; color: #9ec0f5; font-weight: 600;
  }
  .kenya-pill {
    display: flex; align-items: center; gap: 10px;
    padding: 10px 18px; border-radius: 999px;
    background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.16);
    font-size: 14px; font-weight: 600; color: #e2ecf9; letter-spacing: 0.06em;
  }
  .ke-stripe {
    width: 24px; height: 14px; border-radius: 3px;
    background: linear-gradient(180deg, #111 0%, #111 30%, #fff 30%, #fff 36%, #b91c1c 36%, #b91c1c 64%, #fff 64%, #fff 70%, #15803d 70%, #15803d 100%);
  }
  .hero {
    max-width: 1460px;
    animation: fadeUp 0.65s ease-out 0.1s both;
  }
  .pillar-badge {
    display: inline-flex; align-items: center; gap: 10px;
    padding: 8px 18px; border-radius: 8px;
    background: rgba(244, 203, 0, 0.16);
    border: 1px solid rgba(244, 203, 0, 0.45);
    color: #f4cb00; font-size: 16px; font-weight: 800; letter-spacing: 0.14em;
    margin-bottom: 26px;
  }
  .accent-line {
    width: 88px; height: 6px; border-radius: 3px;
    background: #f4cb00; margin-bottom: 28px;
  }
  h1 {
    font-size: ${title.length > 44 ? 62 : 70}px;
    font-weight: 800; line-height: 1.1; letter-spacing: -0.02em;
    color: #ffffff; margin-bottom: 24px;
    text-shadow: 0 6px 32px rgba(0, 0, 0, 0.35);
  }
  .subtitle {
    font-size: 27px; font-weight: 400; line-height: 1.45;
    color: #cfe0fa; max-width: 1220px;
  }
  .footer-area {
    animation: fadeUp 0.65s ease-out 0.25s both;
  }
  .modules-label {
    font-size: 13px; text-transform: uppercase; letter-spacing: 0.14em;
    color: #93b4e8; font-weight: 700; margin-bottom: 14px;
  }
  .pills {
    display: flex; flex-wrap: wrap; gap: 12px;
  }
  .pill {
    padding: 11px 20px; border-radius: 10px;
    background: rgba(255, 255, 255, 0.09);
    border: 1px solid rgba(255, 255, 255, 0.18);
    font-size: 17px; font-weight: 600; color: #f8fafc;
    backdrop-filter: blur(8px);
  }
  .cta-bar {
    margin-top: 26px;
    display: inline-block;
    padding: 15px 28px; border-radius: 12px;
    background: linear-gradient(90deg, #f4cb00 0%, #ffd833 100%);
    color: #07152e; font-size: 20px; font-weight: 800;
    box-shadow: 0 12px 32px rgba(244, 203, 0, 0.28);
  }
  @keyframes fadeUp {
    from { opacity: 0; transform: translateY(20px); }
    to { opacity: 1; transform: translateY(0); }
  }
  @keyframes fadeDown {
    from { opacity: 0; transform: translateY(-14px); }
    to { opacity: 1; transform: translateY(0); }
  }
</style>
</head>
<body>
  <div class="grid-bg"></div>
  <div class="glow-right"></div>
  <div class="frame">
    <div class="topbar">
      <div class="brand">
        <div class="brand-mark">S</div>
        <div>
          <div class="brand-name">SabiEdu</div>
          <div class="brand-sub">Intelligent School &amp; Campus ERP</div>
        </div>
      </div>
      <div class="kenya-pill">
        <span class="ke-stripe"></span>
        <span>Built for Kenyan Schools · 53 Modules</span>
      </div>
    </div>

    <div class="hero">
      <div class="pillar-badge">${escHtml(badge)}</div>
      <div class="accent-line"></div>
      <h1>${escHtml(title)}</h1>
      <p class="subtitle">${escHtml(subtitle)}</p>
      ${isClosing && scene.cta ? `<div class="cta-bar">${escHtml(scene.cta)}</div>` : ''}
    </div>

    <div class="footer-area">
      <div class="modules-label">${isClosing ? 'Key Enterprise Outcomes' : 'Modules Featured In This Chapter'}</div>
      <div class="pills">
        ${modules.map((m) => `<span class="pill">${escHtml(m)}</span>`).join('')}
      </div>
    </div>
  </div>
</body>
</html>`;
}

function injectHudScript(scene) {
  return (sc) => {
    // Hide bottom-right Quick Tools tab during executive demo recording
    if (!document.getElementById('sabiedu-pitch-style')) {
      const st = document.createElement('style');
      st.id = 'sabiedu-pitch-style';
      st.textContent = `
        .fixed.right-0.bottom-6 { display: none !important; }
        @keyframes pitchSlideIn {
          from { opacity: 0; transform: translateY(16px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes pitchPulse {
          0%, 100% { box-shadow: 0 0 0 4px rgba(244, 203, 0, 0.9), 0 0 28px rgba(244, 203, 0, 0.55); }
          50% { box-shadow: 0 0 0 8px rgba(244, 203, 0, 0.45), 0 0 38px rgba(244, 203, 0, 0.75); }
        }
        #sabiedu-pitch-hud {
          position: fixed; inset: 0; pointer-events: none; z-index: 2147483640;
          font-family: 'Segoe UI', 'Rubik', system-ui, sans-serif;
        }
        #sabiedu-pitch-banner {
          position: fixed;
          right: 28px; bottom: 130px;
          max-width: 560px; min-width: 400px;
          background: rgba(7, 21, 46, 0.94);
          backdrop-filter: blur(12px);
          border: 1px solid rgba(255, 255, 255, 0.16);
          border-left: 5px solid #f4cb00;
          border-radius: 12px;
          padding: 14px 18px 13px 16px;
          color: #ffffff;
          box-shadow: 0 18px 42px rgba(4, 10, 24, 0.42);
          animation: pitchSlideIn 0.45s cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        #sabiedu-pitch-banner .top-row {
          display: flex; align-items: center; justify-content: space-between; gap: 16px;
          margin-bottom: 5px;
        }
        #sabiedu-pitch-banner .kicker {
          font-size: 11px; font-weight: 800; letter-spacing: 0.12em;
          text-transform: uppercase; color: #f4cb00;
        }
        #sabiedu-pitch-banner .pillar-tag {
          font-size: 10.5px; font-weight: 700; letter-spacing: 0.06em;
          color: #cbd5e1; background: rgba(255,255,255,0.10);
          padding: 2px 9px; border-radius: 999px; white-space: nowrap;
        }
        #sabiedu-pitch-banner .headline {
          font-size: 19px; font-weight: 700; line-height: 1.25; color: #ffffff;
          margin-bottom: 4px;
        }
        #sabiedu-pitch-banner .summary {
          font-size: 13px; line-height: 1.4; color: #d5e1f5;
          margin-bottom: 9px;
        }
        #sabiedu-pitch-banner .tags {
          display: flex; flex-wrap: wrap; gap: 6px;
        }
        #sabiedu-pitch-banner .tag {
          font-size: 11px; font-weight: 600; color: #e2e8f0;
          background: rgba(21, 101, 192, 0.45);
          border: 1px solid rgba(147, 197, 253, 0.32);
          padding: 2px 9px; border-radius: 6px;
        }
        #sabiedu-spotlight-ring {
          position: fixed; z-index: 2147483641; pointer-events: none;
          border-radius: 8px;
          border: 3px solid #f4cb00;
          animation: pitchPulse 1.1s ease-in-out infinite;
          transition: opacity 0.25s ease;
        }
      `;
      document.head.appendChild(st);
    }

    const mount = () => {
      if (document.getElementById('sabiedu-pitch-hud')) return;
      const hud = document.createElement('div');
      hud.id = 'sabiedu-pitch-hud';
      const banner = document.createElement('div');
      banner.id = 'sabiedu-pitch-banner';
      const tagsHtml = (sc.banner.tags || [])
        .map((t) => `<span class="tag">${String(t).replace(/</g, '&lt;')}</span>`)
        .join('');
      banner.innerHTML = `
        <div class="top-row">
          <span class="kicker">${String(sc.banner.kicker).replace(/</g, '&lt;')}</span>
          <span class="pillar-tag">SabiEdu · Pillar 0${sc.pillarNum}/08</span>
        </div>
        <div class="headline">${String(sc.banner.headline).replace(/</g, '&lt;')}</div>
        <div class="summary">${String(sc.banner.summary).replace(/</g, '&lt;')}</div>
        <div class="tags">${tagsHtml}</div>
      `;
      hud.appendChild(banner);
      document.body.appendChild(hud);
    };

    mount();
    if (!window.__pitchHudInterval) {
      window.__pitchHudInterval = setInterval(mount, 400);
    }

    window.__pitchRunAction = (act) => {
      try {
        if (act.fn === 'scroll') {
          window.scrollTo({ top: act.y || 0, behavior: act.smooth ? 'smooth' : 'auto' });
          return true;
        }
        if (act.fn === 'clickText') {
          const want = String(act.text || '').toLowerCase();
          const candidates = Array.from(document.querySelectorAll(act.selector || 'button, a, div, tr'));
          const hits = candidates.filter((el) => {
            const rect = el.getBoundingClientRect();
            const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
            return rect.width > 10 && rect.height > 10 && (txt === want || (txt.includes(want) && txt.length < 180));
          });
          hits.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            return (ra.width * ra.height) - (rb.width * rb.height);
          });
          const hit = hits[0];
          if (hit) {
            hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
            hit.click();
            return true;
          }
          return false;
        }
        if (act.fn === 'openCourseCard') {
          const want = String(act.title || '').toLowerCase();
          const headings = Array.from(document.querySelectorAll('h2, h3, h4'));
          const h = headings.find((el) => (el.textContent || '').toLowerCase().includes(want));
          const card = h ? h.closest('div.rounded-xl, div.border') : null;
          const btn = card
            ? Array.from(card.querySelectorAll('button')).find((b) => /continue learning|preview|start/i.test(b.textContent || ''))
            : null;
          if (btn) {
            btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
            btn.click();
            return true;
          }
          return false;
        }
        if (act.fn === 'spotlight') {
          const want = String(act.text || '').toLowerCase();
          const els = Array.from(document.querySelectorAll('button, a, span, div'));
          const hits = els.filter((el) => {
            const rect = el.getBoundingClientRect();
            const txt = (el.innerText || '').trim().toLowerCase();
            return rect.width > 24 && rect.height > 18 && rect.width < 420 && rect.height < 160 && rect.top >= 0 && rect.bottom <= window.innerHeight && txt.includes(want);
          });
          hits.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            return (ra.width * ra.height) - (rb.width * rb.height);
          });
          const hit = hits[0];
          const old = document.getElementById('sabiedu-spotlight-ring');
          if (old) old.remove();
          if (hit) {
            const r = hit.getBoundingClientRect();
            const ring = document.createElement('div');
            ring.id = 'sabiedu-spotlight-ring';
            ring.style.left = `${Math.max(4, r.left - 6)}px`;
            ring.style.top = `${Math.max(4, r.top - 6)}px`;
            ring.style.width = `${r.width + 12}px`;
            ring.style.height = `${r.height + 12}px`;
            document.body.appendChild(ring);
            setTimeout(() => ring.remove(), 2600);
            return true;
          }
          return false;
        }
      } catch {
        return false;
      }
      return false;
    };
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function fmtAssTime(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.round((rem - whole) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function fmtSrtTime(sec) {
  const msTotal = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(msTotal / 3600000);
  const m = Math.floor((msTotal % 3600000) / 60000);
  const s = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function escapeAssText(text) {
  return String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}');
}

function writeAssFile(assPath, cues) {
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${WIDTH}
PlayResY: ${HEIGHT}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Segoe UI,35,&H00FFFFFF,&H0000D7FF,&H142E1507,&H00000000,-1,0,0,0,100,100,0,0,3,10,0,2,140,140,26,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const lines = cues.map((c) => {
    const start = fmtAssTime(c.start + LEAD_IN_SEC);
    const end = fmtAssTime(c.end + LEAD_IN_SEC);
    return `Dialogue: 0,${start},${end},Default,,0,0,0,,${escapeAssText(c.text)}`;
  });
  fs.writeFileSync(assPath, header + lines.join('\n') + '\n', 'utf8');
}

function probeDuration(filePath) {
  const res = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf8' },
  );
  if (res.status !== 0) throw new Error(`ffprobe failed on ${filePath}: ${res.stderr}`);
  return parseFloat(res.stdout.trim());
}

async function captureSceneRaw(browser, scene, totalDurationSec, rawPath) {
  const page = await browser.newPage();
  await page.setViewport({ width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 });

  try {
    if (scene.type === 'title_card' || scene.type === 'closing_card') {
      await page.setContent(renderTitleCardHtml(scene), { waitUntil: 'load' });
      await sleep(120);
    } else {
      const uid = String(scene.userId ?? 1);
      await page.evaluateOnNewDocument((u) => {
        try {
          localStorage.setItem('oe_uid', u);
        } catch {}
      }, uid);
      const targetUrl = `${BASE_URL}${scene.url}`;
      await page.goto(targetUrl, { waitUntil: 'networkidle2', timeout: 15000 }).catch(() => {});
      await page
        .waitForFunction(
          () => {
            const t = document.body?.innerText || '';
            return (
              t.trim().length > 20 &&
              !t.includes('Initializing SabiEdu') &&
              !t.includes('Loading record...') &&
              !t.includes('Loading quiz...')
            );
          },
          { timeout: 12000 },
        )
        .catch(() => {});
      await sleep(600);
      await page.evaluate(injectHudScript(scene), scene);
      if (Array.isArray(scene.preActions) && scene.preActions.length > 0) {
        for (const pre of scene.preActions) {
          await page.evaluate((a) => window.__pitchRunAction && window.__pitchRunAction(a), pre).catch(() => {});
          await sleep(450);
        }
        await sleep(2200);
      } else {
        await sleep(250);
      }
    }

    const cdp = await page.createCDPSession();
    const initialShot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    let latestFrame = Buffer.from(initialShot.data, 'base64');

    cdp.on('Page.screencastFrame', async ({ data, sessionId }) => {
      latestFrame = Buffer.from(data, 'base64');
      try {
        await cdp.send('Page.screencastFrameAck', { sessionId });
      } catch {}
    });

    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 92,
      maxWidth: WIDTH,
      maxHeight: HEIGHT,
      everyNthFrame: 1,
    });

    const ff = spawn(
      'ffmpeg',
      [
        '-y',
        '-f', 'image2pipe',
        '-framerate', String(FPS),
        '-vcodec', 'mjpeg',
        '-i', 'pipe:0',
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '19',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        rawPath,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );

    let ffStderr = '';
    ff.stderr.on('data', (d) => { ffStderr += d.toString(); });
    const ffDone = new Promise((resolve, reject) => {
      ff.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg raw exit ${code}: ${ffStderr.slice(-400)}`))));
    });

    const totalFrames = Math.max(25, Math.round(totalDurationSec * FPS));
    const actions = [...(scene.actions || [])];
    let actionIdx = 0;
    const t0 = performance.now();

    for (let f = 0; f < totalFrames; f++) {
      const sec = f / FPS;
      while (actionIdx < actions.length && actions[actionIdx].atSec <= sec) {
        const act = actions[actionIdx++];
        if (scene.type === 'browser') {
          page.evaluate((a) => window.__pitchRunAction && window.__pitchRunAction(a), act).catch(() => {});
        }
      }
      if (!ff.stdin.write(latestFrame)) {
        await new Promise((r) => ff.stdin.once('drain', r));
      }
      const nextTargetMs = ((f + 1) / FPS) * 1000;
      const waitMs = nextTargetMs - (performance.now() - t0);
      if (waitMs > 1) await sleep(waitMs);
    }

    try { await cdp.send('Page.stopScreencast'); } catch {}
    ff.stdin.end();
    await ffDone;
  } finally {
    await page.close().catch(() => {});
  }
}

function finalizeScene(sceneId, totalDurationSec, cues) {
  const rawName = `${sceneId}_raw.mp4`;
  const assName = `${sceneId}.ass`;
  const finalName = `${sceneId}_final.mp4`;
  const assPath = path.join(SCENES_DIR, assName);
  const mp3Rel = `../audio/${sceneId}.mp3`;
  writeAssFile(assPath, cues);

  const fadeOutSt = Math.max(0.3, totalDurationSec - 0.25).toFixed(3);
  const durStr = totalDurationSec.toFixed(3);
  const delayMs = Math.round(LEAD_IN_SEC * 1000);

  const res = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-i', rawName,
      '-i', mp3Rel,
      '-filter_complex',
      `[0:v]ass=${assName},fade=t=in:st=0:d=0.25,fade=t=out:st=${fadeOutSt}:d=0.25[v];[1:a]adelay=${delayMs}|${delayMs},apad=whole_dur=${durStr}[a]`,
      '-map', '[v]',
      '-map', '[a]',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '19',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-ac', '2',
      '-t', durStr,
      '-movflags', '+faststart',
      finalName,
    ],
    { cwd: SCENES_DIR, encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`ffmpeg finalize failed for ${sceneId}: ${res.stderr.slice(-600)}`);
  }
  return path.join(SCENES_DIR, finalName);
}

function concatScenesAndWriteSrt(sceneIds, durationsMap, outputMp4Path) {
  const concatPath = path.join(SCENES_DIR, `${path.basename(outputMp4Path, '.mp4')}_concat.txt`);
  const concatLines = sceneIds.map((id) => `file '${id}_final.mp4'`).join('\n');
  fs.writeFileSync(concatPath, concatLines + '\n', 'utf8');

  const res = spawnSync(
    'ffmpeg',
    ['-y', '-f', 'concat', '-safe', '0', '-i', path.basename(concatPath), '-c', 'copy', '-movflags', '+faststart', outputMp4Path],
    { cwd: SCENES_DIR, encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`ffmpeg concat failed for ${outputMp4Path}: ${res.stderr.slice(-600)}`);
  }

  // Build frame-exact cumulative SRT using actual ffprobe durations of each finalized clip
  let offset = 0;
  let cueNum = 1;
  const srtBlocks = [];
  const chapterMarks = [];

  for (const sid of sceneIds) {
    const clipPath = path.join(SCENES_DIR, `${sid}_final.mp4`);
    const clipDur = probeDuration(clipPath);
    const meta = durationsMap[sid];
    chapterMarks.push({ id: sid, startSec: offset, durSec: clipDur });
    for (const c of meta?.cues || []) {
      const s = offset + LEAD_IN_SEC + c.start;
      const e = offset + LEAD_IN_SEC + c.end;
      srtBlocks.push(`${cueNum++}\n${fmtSrtTime(s)} --> ${fmtSrtTime(e)}\n${c.text}\n`);
    }
    offset += clipDur;
  }

  const srtPath = outputMp4Path.replace(/\.mp4$/i, '.srt');
  fs.writeFileSync(srtPath, srtBlocks.join('\n'), 'utf8');
  return { mp4Path: outputMp4Path, srtPath, totalDurSec: offset, chapterMarks };
}

async function main() {
  const args = parseArgs();
  const manifest = buildManifest();
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(`Manifest exported (${manifest.scenes.length} scenes, ${manifest.totalModules} modules) -> ${MANIFEST_PATH}`);

  if (args.exportManifest) return;

  if (!fs.existsSync(DURATIONS_PATH)) {
    throw new Error(`Audio timings missing (${DURATIONS_PATH}). Run generate_tts.py first.`);
  }
  const durationsMap = JSON.parse(fs.readFileSync(DURATIONS_PATH, 'utf8'));

  let selectedPillars = [];
  let includeMaster = false;
  if (args.all) {
    selectedPillars = PILLARS;
    includeMaster = true;
  } else if (args.pillar) {
    const p = PILLARS.find((x) => x.id === args.pillar);
    if (!p) throw new Error(`Unknown pillar: ${args.pillar}`);
    selectedPillars = [p];
  } else {
    throw new Error('Specify --export-manifest, --pillar <id>, or --all');
  }

  const scenesToRender = [];
  if (includeMaster) scenesToRender.push(manifest.scenes.find((s) => s.id === '00_intro'));
  for (const p of selectedPillars) {
    for (const sc of manifest.scenes.filter((s) => s.pillarId === p.id)) scenesToRender.push(sc);
  }
  if (includeMaster) scenesToRender.push(manifest.scenes.find((s) => s.id === '99_outro'));

  const exe = findBrowserExecutable();
  console.log(`Launching headless browser: ${exe}`);
  const browser = await puppeteer.launch({
    executablePath: exe,
    headless: 'new',
    defaultViewport: { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 },
    args: [
      `--window-size=${WIDTH},${HEIGHT}`,
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });

  try {
    for (let i = 0; i < scenesToRender.length; i++) {
      const sc = scenesToRender[i];
      const finalPath = path.join(SCENES_DIR, `${sc.id}_final.mp4`);
      const rawPath = path.join(SCENES_DIR, `${sc.id}_raw.mp4`);
      const timing = durationsMap[sc.id];
      if (!timing) throw new Error(`Missing TTS audio timing for scene ${sc.id}`);

      if (fs.existsSync(finalPath) && !args.force) {
        console.log(`[${i + 1}/${scenesToRender.length}] ${sc.id}: cached (${probeDuration(finalPath).toFixed(2)}s)`);
        continue;
      }

      const totalDur = Number((timing.durationSec + LEAD_IN_SEC + TRAIL_OUT_SEC).toFixed(3));
      if (!fs.existsSync(rawPath) || args.force) {
        console.log(`[${i + 1}/${scenesToRender.length}] Capturing ${sc.id} (${sc.type}, ${totalDur.toFixed(2)}s)...`);
        await captureSceneRaw(browser, sc, totalDur, rawPath);
      } else {
        console.log(`[${i + 1}/${scenesToRender.length}] Reusing raw capture for ${sc.id}...`);
      }
      finalizeScene(sc.id, totalDur, timing.cues);
      console.log(`  -> finalized ${sc.id}_final.mp4`);
    }
  } finally {
    await browser.close().catch(() => {});
  }

  const results = [];
  for (const p of selectedPillars) {
    const outMp4 = path.join(OUT_DIR, p.filename);
    const info = concatScenesAndWriteSrt(
      p.scenes.map((s) => s.id),
      durationsMap,
      outMp4,
    );
    results.push({ id: p.id, title: p.title, ...info });
    console.log(`Rendered Pillar ${p.num}: ${outMp4} (${info.totalDurSec.toFixed(1)}s)`);
  }

  if (includeMaster) {
    const allIds = ['00_intro', ...PILLARS.flatMap((p) => p.scenes.map((s) => s.id)), '99_outro'];
    const masterMp4 = path.join(OUT_DIR, '00_SabiEdu_Master_Executive_Pitch.mp4');
    const info = concatScenesAndWriteSrt(allIds, durationsMap, masterMp4);
    results.unshift({ id: 'master', title: 'Master Executive Pitch', ...info });
    console.log(`Rendered MASTER PITCH: ${masterMp4} (${info.totalDurSec.toFixed(1)}s)`);
  }

  fs.writeFileSync(path.join(WORK_DIR, 'render_summary.json'), JSON.stringify(results, null, 2), 'utf8');
}

main().catch((err) => {
  console.error('STUDIO ERROR:', err);
  process.exit(1);
});
