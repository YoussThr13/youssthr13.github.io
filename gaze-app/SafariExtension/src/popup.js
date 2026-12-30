const api = globalThis.browser ?? globalThis.chrome;
const choices = [
  ['on', 'Protection', [[true, 'On'], [false, 'Off']], true],
  ['viewer', 'Who is using this iPhone', [['man', 'Man'], ['woman', 'Woman']], 'man'],
  ['level', 'Level', [['regular', 'Regular'], ['strict', 'Strict']], 'regular'],
  ['videos', 'Videos (not checked yet)', [[false, 'Hide'], [true, 'Show']], false],
];
api.storage.local.get(choices.map(c => c[0])).then(saved => {
  for (const [key, label, options, standard] of choices) {
    const set = document.createElement('fieldset'), row = document.createElement('div');
    set.append(Object.assign(document.createElement('legend'), { textContent: label }), row);
    const draw = value => [...row.children].forEach((b, i) => b.setAttribute('aria-pressed', options[i][0] === value));
    for (const [value, name] of options) {
      const b = Object.assign(document.createElement('button'), { textContent: name, id: `${key}-${value}` });
      b.onclick = () => { api.storage.local.set({ [key]: value }); draw(value); };
      row.append(b);
    }
    draw(saved[key] ?? standard);
    document.getElementById('main').append(set);
  }
});
const status = document.getElementById('status');
(async () => {
  let problem = 'Close Safari and open it again.';
  for (let i = 0; i < 20; i++) { // the background part may still be waking up
    const s = await api.runtime.sendMessage({ type: 'status' }).catch(() => null);
    if (s?.ready) { status.textContent = 'Pictures are checked on this iPhone.'; return; }
    if (s) { problem = s.problem; break; }
    await new Promise(r => setTimeout(r, 500));
  }
  status.textContent = `The detectors could not start. ${problem}`;
})();
