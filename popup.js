const DEFAULTS = {
  enabled: true,
  arrows: true,
  hosts: ['localhost'],
  depth: 12,
  multipv: 3,
  boardSel: 'wc-chess-board, chess-board, .board',
  highlightSel: '.highlight'
};

const $ = (id) => document.getElementById(id);

async function load() {
  const s = Object.assign({}, DEFAULTS, await browser.storage.local.get(Object.keys(DEFAULTS)));
  $('enabled').checked = !!s.enabled;
  $('arrows').checked = !!s.arrows;
  $('hosts').value = (s.hosts || []).join('\n');
  $('depth').value = s.depth;
  $('multipv').value = s.multipv;
  $('boardSel').value = s.boardSel;
  $('highlightSel').value = s.highlightSel;
}

async function save() {
  const hosts = $('hosts').value.split('\n').map((x) => x.trim()).filter(Boolean);
  await browser.storage.local.set({
    enabled: $('enabled').checked,
    arrows: $('arrows').checked,
    hosts,
    depth: Math.min(22, Math.max(6, +$('depth').value || 12)),
    multipv: Math.min(5, Math.max(1, +$('multipv').value || 3)),
    boardSel: $('boardSel').value.trim() || DEFAULTS.boardSel,
    highlightSel: $('highlightSel').value.trim() || DEFAULTS.highlightSel
  });
  $('msg').textContent = 'Saved. If the site is already open, the panel will show up on its own.';
}

$('save').addEventListener('click', save);

$('addCur').addEventListener('click', async () => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  try {
    const host = new URL(tab.url).host;
    const list = $('hosts').value.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!list.includes(host)) list.push(host);
    $('hosts').value = list.join('\n');
    await save();
  } catch (e) {
    $('msg').textContent = "Couldn't read the address of this tab.";
  }
});

load();
