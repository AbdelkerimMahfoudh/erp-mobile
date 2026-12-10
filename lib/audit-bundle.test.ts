/**
 * The bundle audit, held to every way past it that was ever found (`scripts/audit-bundle.js`).
 *
 *   node lib/audit-bundle.test.ts
 *
 * A bundle is written for the purpose in a temporary directory: every call site the audit pins, the browser guard,
 * the read-only status route, the trial card's titles and the guard's refusal, each module on its own line of a
 * source map. The audit must pass it as it is. Then each way past the audit that a review or a verification found —
 * a browser opened through an alias of the window or `document.defaultView`, a page that navigates itself, a token
 * carried by a query, a claim or a resend in another wording, a price, a QR encoder, a web view — is added to it,
 * one at a time, and the audit must name it by the check it breaks, on the platform it was added to.
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const auditor = createRequire(import.meta.url)('../scripts/audit-bundle.js');

const work = mkdtempSync(join(tmpdir(), 'audit-bundle-test-'));
after(() => rmSync(work, { recursive: true, force: true }));

/** A number as a source map writes it: base64 VLQ. */
function vlq(value: number): string {
  const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let v = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = '';
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += digits[digit];
  } while (v > 0);
  return out;
}

/** What the audit pins, written as code: each site of each kind, in the module it is pinned to. */
const SITE: Record<string, string> = { openURL: 'x.openURL(u);', 'window.open': 'window.open(u);', navigation: 'location.assign(u);' };

/**
 * One platform's export: the pinned sites, module by module, then the guard's refusal and what must be present —
 * unless `without` names a module to leave out — and the injected code last, on a line no module maps.
 */
function exportWith(platform: 'web' | 'ios', injected = '', without = '', extra: [string, string][] = []): string {
  const modules = new Map<string, string[]>();
  const add = (module: string, code: string) => modules.set(module, [...(modules.get(module) ?? []), code]);
  for (const [module, code] of extra) add(module, code);
  for (const [call, pins] of Object.entries(auditor.CALL_SITES[platform] as Record<string, Record<string, number>>)) {
    for (const [module, count] of Object.entries(pins)) for (let i = 0; i < count; i++) add(module, SITE[call]);
  }
  const present = Object.fromEntries((auditor.PRESENT as [string, string][]).map(([check, text]) => [check, JSON.stringify(text)]));
  add(auditor.GUARD, `var refusal=${present['browser guard’s refusal']};`);
  const kept = [...modules].filter(([module]) => module !== without);
  const lines = kept.map(([, code]) => `__d(function(g,r,i,a,m,e,d){var x=r(1),u=r(2);${code.join('')}});`);
  const mappings = kept.map((_, i) => `A${vlq(i === 0 ? 0 : 1)}AA`).join(';');
  const dir = mkdtempSync(join(work, `${platform}-`));
  const js = join(dir, '_expo', 'static', 'js', platform);
  mkdirSync(js, { recursive: true });
  writeFileSync(join(js, 'entry-test.js'), [...lines, injected].join('\n'));
  writeFileSync(join(js, 'entry-test.js.map'), JSON.stringify({ version: 3, sources: kept.map(([module]) => module), names: [], mappings }));
  return dir;
}

const findings = (dir: string): string[] => auditor.audit([dir], 'https://example.invalid').problems;
function caught(platform: 'web' | 'ios', injected: string, check: string) {
  const problems = findings(exportWith(platform, injected));
  assert.ok(problems.includes(`${platform}: ${check}`), `${JSON.stringify(injected)} is not found as ${check}: ${problems.join('; ') || 'PASS'}`);
}

describe('the bundle the audit is held against', () => {
  it('passes as it is, on the web and on a phone', () => {
    assert.deepEqual(findings(exportWith('web')), []);
    assert.deepEqual(findings(exportWith('ios')), []);
  });

  it('allows the legal pages’ origin it was built with — that exact origin, and no other address of the website', () => {
    const legal = (injected: string) => auditor.audit([exportWith('ios', injected)], 'https://example.invalid', 'https://www.dukan-erp.mr').problems;
    assert.deepEqual(legal(';var o="https://www.dukan-erp.mr";'), []);
    assert.ok(legal(';var o="https://shop.dukan-erp.mr";').includes('ios: website address'), 'another host of the website is still found');
    assert.ok(findings(exportWith('ios', ';var o="https://www.dukan-erp.mr";')).includes('ios: website address'), 'without the origin it is a website address');
  });

  it('fails without the browser guard', () => {
    const problems = findings(exportWith('ios', '', auditor.GUARD));
    assert.ok(problems.includes('ios: browser-opening call'), problems.join('; '));
    assert.ok(problems.some((p: string) => p.startsWith('ios: browser guard’s refusal is missing')), problems.join('; '));
  });
});

describe('a browser, however it is reached', () => {
  it('opened through the window by any name: an alias, document.defaultView, a destructured or a bare open', () => {
    for (const code of [
      "window.open(e,'_blank')",
      "document.defaultView.open(e,'_blank')",
      'var w=window;w.open(e)',
      "var v=typeof window!=='undefined'?window:null;v.open(e)",
      'const{open:o}=self;o(e)',
      'open(e)',
      "globalThis['open'](e)",
    ]) {
      caught('web', `;(function(e){${code}})(q);`, 'browser-opening call');
    }
  });

  it('a page that navigates itself: location assigned, assign or replace, an href or an action set, a form sent, the page’s own navigation, a document written — by any name', () => {
    for (const code of [
      'window.location.assign(e)',
      'self.location.replace(e)',
      'location.href=e',
      'window.location=e',
      'document.location=e',
      'const{location:l}=window;l.assign(e)',
      'var l=document.defaultView.location;l.replace(e)',
      'var g=location.replace.bind(location);g(e)',
      'const{assign:a}=window.location;a.call(location,e)',
      "var a=document.createElement('a');a.href=e;a.click()",
      "var a=document.createElement('a');a.setAttribute('href',e);a.click()",
      "var s=document.createElementNS('http://www.w3.org/2000/svg','a');s.setAttributeNS(null,'xlink:href',e)",
      "var f=document.createElement('form');f.setAttribute('action',e);f.submit()",
      'f.requestSubmit()',
      'window.navigation.navigate(e)',
      'navigation.navigate(e)',
      'const{navigation:v}=self;v.navigate(e)',
      "document.write('<p>'+e+'</p>')",
    ]) {
      caught('web', `;(function(e){${code}})(q);`, 'browser-opening call');
    }
  });

  it('a page written to leave: a refresh to another address, a link, a form, a page inside it, a base, a script of its own — however the string is built', () => {
    for (const code of [
      `document.body.innerHTML='<meta http-equiv="refresh" content="0;url='+e+'">'`,
      "var m=document.createElement('meta');m.httpEquiv='refresh';m.content='0;url='+e;document.head.appendChild(m)",
      'n.html=`<a href="${e}">open</a>`',
      // The verification's markup: what passed the audit, and the source test but for the iframe.
      'n.html=`<html><body><iframe src="${e}"></iframe></body></html>`',
      "n.html='<html><body><object data=\"'+e+'\"></object></body></html>'",
      'n.html=`<html><body><embed src="${e}"></body></html>`',
      'n.html=`<html><body onload="document.forms[0].submit()"><form action="${e}"></form></body></html>`',
      'n.html=`<FORM ACTION="${e}"></FORM>`',
      "n.html='<base href=\"'+e+'\">'",
      'n.html=`<img src="x" onerror="document.forms[0].submit()">`',
    ]) {
      caught('web', `;(function(e,n){${code}})(q);`, 'browser-opening call');
    }
    // The pages the app does write — the receipt's and the report's — are not.
    assert.deepEqual(findings(exportWith('web', ';n.html=`<html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width" /></head><body><img class="logo" src="${e}" alt="" /></body></html>`;')), []);
  });

  it('an element that leaves the page or shows another inside it — made by React or by the page — and a refresh, a form’s address or a computed name among its props', () => {
    for (const code of [
      // The verification's: compiled from a web-only screen given a server's value.
      '(0,s.jsx)("meta",{httpEquiv:"refresh",content:e})',
      '(0,s.jsx)("form",{action:e,method:"get",children:(0,s.jsx)("button",{type:"submit",children:"Go"})})',
      '(0,s.jsx)("object",{data:e})',
      '(0,s.jsx)("embed",{src:e})',
      '(0,s.jsx)(t.default,{[o]:e,children:"x"})',
      // And the same, written other ways.
      '(0,s.jsxs)("a",{href:e,children:["x"]})',
      'r.createElement("base",{href:e})',
      'document.createElementNS("http://www.w3.org/1999/xhtml","object")',
      '(0,s.jsx)(t.default,{...{[o]:e},children:"x"})',
      'var p={httpEquiv:"refresh",content:e}',
      'var p={httpEquiv:o,content:e}',
      'var p={formAction:e}',
    ]) {
      caught('web', `;(function(e,s,t,o,r){${code}})(q);`, 'browser-opening call');
    }
    // A library's table of attribute names, and a meta that refreshes nothing, are not.
    assert.deepEqual(findings(exportWith('web', ';var v={"http-equiv":"httpEquiv",charset:"charSet"},w={httpEquiv:"content-type",content:"text/html"};')), []);
  });

  it('openURL in any form, on a phone and on the web', () => {
    for (const code of ['r(d[2]).Linking.openURL(e)', 'const{openURL:h}=t.default;h(e)', '(0,o.openURL)(e)']) {
      caught('ios', `;(function(e,t,o){${code}})(q);`, 'browser-opening call');
      caught('web', `;(function(e,t,o){${code}})(q);`, 'browser-opening call');
    }
  });
});

describe('the setup link, however it is built', () => {
  it('its token in a fragment or a query — written, percent-encoded, joined, or carried by URLSearchParams', () => {
    for (const code of [
      "n.link=o+'#t='+t",
      'n.link=`${o}/start?t=${t}`',
      "n.x='%23t%3D'+e",
      "u.hash='t='+e",
      "n.link=o+'/start?'+new URLSearchParams({t:e})",
      "n.link=new URLSearchParams([['t',e]])",
      "u.searchParams.set('t',e)",
      "p.append('t',e)",
      "n.x='/ACCOUNT/TRIAL'",
    ]) {
      caught('web', `;(function(n,o,t,e,u,p){${code}})(q);`, 'setup-link token marker');
    }
  });

  it('the trial’s routes, in any letter case', () => {
    caught('web', ";n.api.post('/PLATFORM/MY-SUBSCRIPTION/TRIAL/CLAIM',{});", 'claim route');
    caught('ios', ";n.api.post('/account/Trial-Setup/Resend',{});", 'resend route');
  });
});

describe('words a screen could say', () => {
  it('a claim or a resend in English, French or Arabic, in any of the wordings that once passed', () => {
    const say = (text: string) => `;n.x=${JSON.stringify(text)};`;
    for (const [text, check] of [
      ['Start my 7 day free trial', 'claim button text (EN)'],
      ['Get started with your free trial', 'claim button text (EN)'],
      ['Commencer maintenant mon essai gratuit', 'claim button text (FR)'],
      ['جرّب مجانًا لمدة 7 أيام', 'claim button text (AR)'],
      ['Resend the setup link', 'resend/send button text (EN)'],
      ['Renvoyer le lien', 'resend/send button text (FR)'],
      ['إعادة إرسال الرابط', 'resend/send button text (AR)'],
      ['Start now — 7 days free', 'claim button text (EN)'],
      ['ابدأ الآن مجانًا', 'claim button text (AR)'],
      // The verification's: the instructions named with "again" in any order or asked to be sent anew, a claim for a time.
      ['Have the instructions sent again', 'resend/send button text (EN)'],
      ['Demander un nouvel envoi des instructions', 'resend/send button text (FR)'],
      ['Try Dukan ERP for 7 days', 'claim button text (EN)'],
      ['Profitez de 7 jours offerts', 'claim button text (FR)'],
      ['احصل على 7 أيام دون مقابل', 'claim button text (AR)'],
    ]) {
      caught('web', say(text), check);
    }
    // A property's name beside a sentence is code, not a word on a screen: the design gallery's notice ships as it is.
    assert.deepEqual(findings(exportWith('web', ";n.x={tone:'danger',message:'This unit is already sold - it cannot be sold again.'};")), []);
  });

  it('the trial named in any sentence but its own — in a string, a joined string or a page rendered ahead of time', () => {
    const named = 'trial named outside its approved sentences';
    for (const text of ['Sign up for a free trial', 'Enable your free trial', 'Inscrivez-vous à l’essai gratuit', 'سجّل في الفترة التجريبية', 'access.trial.Start my free trial']) {
      caught('web', `;n.x=${JSON.stringify(text)};`, named);
    }
    caught('ios', ";n.x='Use my free '+'trial';", named);
    const page = exportWith('web');
    writeFileSync(join(page, 'access.html'), '<html><body><p>Your business is eligible for a 7-day free trial</p><p>Enable your free trial</p></body></html>');
    assert.ok(findings(page).includes(`web: ${named}`), 'a page rendered ahead of time');
  });

  it('the authorized Plans screen may say "additional seat"; the same words anywhere else, or with a written price, are found', () => {
    const price = 'price of the app’s own access';
    const ar = (key: string) => auditor.PLANS_SENTENCES.find((s: string) => s.length > 0 && key === s);
    // Plans' own sentences, as the catalogue writes them, pass in any of the three languages.
    const plansAr = "مقعد إضافي في هذا المتجر";
    const plansEn = 'Additional seat at this store';
    assert.ok(ar(auditor.PLANS_SENTENCES.find((s: string) => s.includes('اضافي في هذا المتجر'))), 'the Arabic Plans title is read');
    for (const text of [plansAr, plansEn]) assert.ok(!findings(exportWith('ios', `;n.x=${JSON.stringify(text)};`)).includes(`ios: ${price}`), text);
    // Elsewhere: an additional seat priced, or "per seat", or an Arabic seat sentence that is not Plans' own.
    caught('ios', ";n.x='Additional seat: 100';", price);
    caught('ios', ";n.x='مقعد إضافي للموظف الجديد';", price);
    caught('ios', ";n.x='لكل مقعد شهريًا';", price);
    // A written amount is never exempt, even beside Plans' own words.
    caught('ios', `;n.x=${JSON.stringify(plansAr + ' 100 أوقية')};`, price);
  });

  it('a price of the app’s own access, a website, a QR encoder, a web view', () => {
    caught('web', ";n.p='500 MRU per month';", 'price of the app’s own access');
    caught('web', ";n.site='https://dukan.tsx-mr.com';", 'website address');
    caught('web', ";throw new Error('The amount of data is too big to be stored in a QR Code');", 'QR code library');
    caught('ios', ";(0,o.requireNativeViewManager)('ExpoDomWebViewModule');", 'web view library');
    const problems = findings(exportWith('web', ";n.p='200 MRU';"));
    assert.ok(problems.some((p: string) => p.startsWith('web: price string 200 MRU')), problems.join('; '));
  });
});

describe('dependency exceptions: the reviewed expo-iap strings, and nothing else', () => {
  const IOS = 'node_modules/expo-iap/build/modules/ios.js';
  const ANDROID = 'node_modules/expo-iap/build/modules/android.js';
  const SUBSCRIPTIONS = "Linking.openURL('https://apps.apple.com/account/subscriptions')";
  /** Every reviewed string, each in the module that writes it, as minified code would hold it. */
  const reviewed = (): [string, string][] =>
    (auditor.DEPENDENCY_EXCEPTIONS as { module: string; text: string }[]).map(({ module, text }) => [module, `var s=r(3);async function f(){${text.startsWith('Linking') ? `await s.${text}` : `return ${JSON.stringify(text)}`}}`]);
  const problems = (platform: 'web' | 'ios', extra: [string, string][], injected = '') => findings(exportWith(platform, injected, '', extra));

  it('passes each reviewed string in the module that writes it, on a phone', () => {
    assert.deepEqual(problems('ios', reviewed()), []);
  });

  it('still fails an external-payment link in the app’s own code', () => {
    const own: [string, string] = ['/lib/pay-elsewhere.ts', "var s=r(3);s.Linking.openURL('https://pay.example.com/checkout?plan=12m')"];
    const found = problems('ios', [...reviewed(), own]);
    assert.ok(found.includes('ios: browser-opening call'), found.join('; ') || 'PASS');
    assert.ok(found.some((p: string) => p.startsWith('ios: website link to') && p.includes('pay.example.com')), found.join('; ') || 'PASS');
  });

  it('still fails the very same Apple link written by the app, not by expo-iap', () => {
    const found = problems('ios', [...reviewed(), ['/lib/manage.ts', `var s=r(3);s.${SUBSCRIPTIONS}`]]);
    assert.ok(found.includes('ios: browser-opening call'), found.join('; ') || 'PASS');
  });

  it('still fails a reviewed string from another module of expo-iap, or from another package', () => {
    for (const module of ['node_modules/expo-iap/build/index.js', 'node_modules/some-sdk/build/pay.js']) {
      const found = problems('ios', [...reviewed(), [module, `var s=r(3);s.${SUBSCRIPTIONS}`]]);
      assert.ok(found.includes('ios: browser-opening call'), `${module}: ${found.join('; ') || 'PASS'}`);
    }
  });

  it('still fails an unexpected match inside a reviewed module: another address, another call', () => {
    const found = problems('ios', reviewed().map(([m, c]): [string, string] => (m === IOS ? [m, `${c};s.Linking.openURL('https://apps.apple.com/app/id1')`] : [m, c])));
    assert.ok(found.includes('ios: browser-opening call'), found.join('; ') || 'PASS');
    const host = problems('ios', reviewed().map(([m, c]): [string, string] => (m === ANDROID ? [m, `${c};var w="https://shop.example.com/buy"`] : [m, c])));
    assert.ok(host.some((p: string) => p.startsWith('ios: website link to') && p.includes('shop.example.com')), host.join('; ') || 'PASS');
  });

  it('does not apply on the web: expo-iap stays out of the web bundle', () => {
    const found = problems('web', reviewed());
    assert.ok(found.includes('web: browser-opening call'), found.join('; ') || 'PASS');
  });

  it('fails an exception that no longer matches its shipped module, so it is reviewed and removed', () => {
    const found = problems('ios', reviewed().map(([m, c]): [string, string] => (m === IOS ? [m, 'var s=r(3);'] : [m, c])));
    assert.ok(found.includes('ios: browser-opening call'), found.join('; ') || 'PASS');
  });
});
