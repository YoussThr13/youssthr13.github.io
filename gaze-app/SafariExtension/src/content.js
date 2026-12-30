(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const SMALL = 48; // icons and buttons, in points
  const AHEAD = '600px'; // how far below the screen to check in advance
  const settings = { on: true, viewer: 'man', level: 'regular', videos: false };
  const root = document.documentElement;
  const original = new WeakMap(); // what the page asked for, before we changed it
  const judged = new WeakMap(); // the address each element was last checked for
  const ours = new WeakMap(); // the blurred copy each element is showing
  let ready = false;
  let round = 0; // goes up when the settings change, so late answers for the old ones are dropped

  const applySettings = () => {
    root.toggleAttribute('data-gaze-off', !settings.on);
    root.toggleAttribute('data-gaze-videos', settings.videos);
  };

  const ask = async url => {
    // Only the page itself can read its own blob: pictures.
    if (url.startsWith('blob:')) url = await fetch(url).then(r => r.blob()).then(toDataUrl);
    const { viewer, level } = settings;
    return send({ type: 'check', url, settings: { viewer, level } });
  };
  // Right after the browser opens, the background part may not be listening yet.
  const send = async message => {
    for (let wait = 250; ; wait *= 2) {
      try {
        const answer = await api.runtime.sendMessage(message);
        if (answer) return answer;
      } catch (e) { if (wait > 5000) throw e; }
      if (wait > 5000) throw Error('No answer');
      await new Promise(r => setTimeout(r, wait));
    }
  };
  const toDataUrl = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

  // Pictures

  const near = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) {
      near.unobserve(e.target);
      e.target.localName === 'img' ? checkPicture(e.target) : checkBack(e.target);
    }
  }, { rootMargin: AHEAD });

  function watch(img) {
    if (!ready || !settings.on || judged.get(img) === (img.currentSrc || img.src) && img.dataset.gaze === 'done') return;
    if (ours.has(img) && img.src === ours.get(img) && !img.srcset) return; // our own copy: never check it again
    delete img.dataset.gaze;
    near.unobserve(img); // observing again makes it report again
    near.observe(img);
  }

  async function checkPicture(img) {
    if (!img.complete || !img.naturalWidth) return; // its load event brings it back here
    const url = img.currentSrc || img.src;
    const box = img.getBoundingClientRect();
    const tiny = Math.max(img.naturalWidth, img.naturalHeight) <= SMALL
      || (box.width > 0 && Math.max(box.width, box.height) <= SMALL);
    if (tiny) return show(img, url);
    judged.set(img, url);
    const mine = round;
    let result;
    try { result = await ask(url); } catch (e) { result = { state: 'failed', why: String(e) }; }
    if (mine !== round || (img.currentSrc || img.src) !== url) return; // the page changed it meanwhile
    if (result?.state === 'clear') return show(img, url);
    if (result?.state === 'blurred') return replace(img, result.picture);
    img.dataset.gaze = 'failed'; // stays hidden
    console.debug('Gaze could not check a picture:', result?.why);
  }

  function show(img, url) {
    judged.set(img, url);
    img.dataset.gaze = 'done';
  }

  function replace(img, picture) {
    const sources = img.parentElement?.localName === 'picture' ? [...img.parentElement.querySelectorAll('source')] : [];
    original.set(img, { src: img.getAttribute('src'), srcset: img.getAttribute('srcset'),
      sources: sources.map(s => [s, s.getAttribute('srcset')]) });
    // Keep the size the page gave it: a different file must not move the page around.
    const { width, height } = img.getBoundingClientRect();
    if (!img.getAttribute('width') && !img.style.width && width) img.style.aspectRatio ||= `${width} / ${height}`;
    judged.set(img, picture);
    ours.set(img, picture);
    for (const s of sources) s.removeAttribute('srcset');
    img.removeAttribute('srcset');
    img.addEventListener('load', () => { if (img.src === picture) show(img, picture); }, { once: true });
    img.src = picture;
  }

  function restore(img) {
    const was = original.get(img);
    const mine = ours.get(img);
    ours.delete(img);
    if (!was || mine !== img.src) return;
    original.delete(img);
    judged.delete(img);
    for (const [s, srcset] of was.sources) if (srcset != null) s.setAttribute('srcset', srcset);
    if (was.srcset != null) img.setAttribute('srcset', was.srcset);
    if (was.src != null) img.setAttribute('src', was.src); else img.removeAttribute('src');
  }

  // Pictures set as the background of something else

  const backUrl = el => /url\(["']?(.*?)["']?\)/.exec(getComputedStyle(el).backgroundImage)?.[1];

  function lookForBacks(from) {
    if (!settings.on) return;
    for (const el of [from, ...from.querySelectorAll('div,a,span,section,figure,li,header,article,button,i,p,td,main,body')]) {
      if (el.dataset?.gazeBack || el.localName === 'img') continue;
      const url = backUrl(el);
      if (!url || (el.offsetWidth <= SMALL && el.offsetHeight <= SMALL)) continue;
      original.set(el, { url: new URL(url, document.baseURI).href, style: el.style.backgroundImage });
      el.dataset.gazeBack = 'wait';
      near.observe(el);
    }
  }

  async function checkBack(el) {
    const was = original.get(el);
    if (!was) return;
    const mine = round;
    let result;
    try { result = await ask(was.url); } catch { return; }
    if (mine !== round) return;
    if (result?.state === 'blurred') el.style.backgroundImage = `url("${result.picture}")`;
    if (result?.state === 'blurred' || result?.state === 'clear') el.dataset.gazeBack = 'done';
  }

  // Following the page as it changes

  let looking = new Set();
  const lookSoon = el => {
    if (!looking.size) setTimeout(() => {
      const all = looking;
      looking = new Set();
      for (const e of all) if (e.isConnected) lookForBacks(e);
    }, 100);
    looking.add(el);
  };
  const added = node => {
    if (node.nodeType !== 1) return;
    if (node.localName === 'img') return watch(node);
    node.querySelectorAll('img').forEach(watch);
    lookSoon(node);
  };
  const changes = new MutationObserver(list => {
    for (const c of list) {
      if (c.type === 'childList') c.addedNodes.forEach(added);
      else if (c.target.localName === 'img') watch(c.target);
      else if (c.target.localName === 'source') c.target.parentElement?.querySelectorAll('img').forEach(watch);
    }
  });
  // Also catches a page swapping in another size of the same picture.
  document.addEventListener('load', e => { if (e.target.localName === 'img') watch(e.target); }, true);

  function lookAtEverything() {
    document.querySelectorAll('img').forEach(watch);
    if (document.body) lookForBacks(document.body);
  }

  function startAgain() {
    round++;
    applySettings();
    for (const img of document.querySelectorAll('img')) { restore(img); delete img.dataset.gaze; judged.delete(img); }
    for (const el of document.querySelectorAll('[data-gaze-back]')) {
      const was = original.get(el);
      if (was) el.style.backgroundImage = was.style;
      delete el.dataset.gazeBack;
    }
    if (settings.on) lookAtEverything();
  }

  changes.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset'] });
  api.storage.local.get(Object.keys(settings)).then(saved => {
    Object.assign(settings, saved);
    ready = true;
    applySettings();
    lookAtEverything();
    if (settings.on) { try { api.runtime.connect({ name: 'page' }); } catch {} }
  });
  api.storage.onChanged.addListener(list => {
    for (const k in list) if (k in settings) settings[k] = list[k].newValue ?? settings[k];
    startAgain();
  });
  document.addEventListener('DOMContentLoaded', () => ready && lookAtEverything());
})();
