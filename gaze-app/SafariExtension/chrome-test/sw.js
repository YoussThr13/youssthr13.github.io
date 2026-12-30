const make = () => chrome.offscreen.createDocument({ url: 'background.html', reasons: ['DOM_PARSER'], justification: 'Checks pictures' }).catch(() => {});
make();
chrome.runtime.onStartup.addListener(make);
chrome.runtime.onInstalled.addListener(make);
