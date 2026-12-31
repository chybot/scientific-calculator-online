import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const distDir = path.resolve(import.meta.dirname, '..', 'dist');

function walkHtml(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkHtml(full, acc);
    else if (entry.name.endsWith('.html')) acc.push(full);
  }
  return acc.sort();
}

function extractLinks(htmlFragment: string): Array<{ href: string; text: string }> {
  const matches = [...htmlFragment.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  return matches.map((m) => ({
    href: m[1],
    text: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  }));
}

const NO_ADS_PAGES = new Set([
  '404.html',
  'about/index.html',
  'contact/index.html',
  'privacy/index.html',
  'terms/index.html',
]);

test('AdSense loader script is strictly isolated: 1x on 26 tool/guide pages, 0x on 404 + 4 trust/legal pages', () => {
  const files = walkHtml(distDir);
  assert.equal(files.length, 31, 'Expected 31 built HTML files (30 sitemap pages + 404.html)');

  let adsEnabledCount = 0;
  let adsSuppressedCount = 0;

  for (const file of files) {
    const rel = path.relative(distDir, file).replace(/\\/g, '/');
    const html = fs.readFileSync(file, 'utf8');
    const anyAdsenseScript = html.match(/<script\b[^>]*adsbygoogle\.js[^>]*>/gi) ?? [];
    const exactClientScript = html.match(/pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js\?client=ca-pub-1803808465687652/g) ?? [];

    if (NO_ADS_PAGES.has(rel)) {
      assert.equal(anyAdsenseScript.length, 0, `${rel} must NOT load any adsbygoogle.js script`);
      adsSuppressedCount++;
    } else {
      assert.equal(anyAdsenseScript.length, 1, `${rel} must load adsbygoogle.js once`);
      assert.equal(exactClientScript.length, 1, `${rel} must match publisher ca-pub-1803808465687652`);
      adsEnabledCount++;
    }
  }

  assert.equal(adsEnabledCount, 26);
  assert.equal(adsSuppressedCount, 5);
});

test('Global Header, Footer, CalculatorHub, and LanguageSwitcher links and anchor text remain untouched', () => {
  const expectedEnHeader = [
    { href: '/', text: 'SciCalc Online' },
    { href: '/', text: 'TI-30XS MultiView' },
    { href: '/ti-85/', text: 'TI-85' },
    { href: '/ti-84/', text: 'TI-84 Plus' },
    { href: '/ti-nspire/', text: 'TI-Nspire CX' },
    { href: '/ti-30xa/', text: 'TI-30XA' },
    { href: '/ti-30xiis/', text: 'TI-30X IIS' },
    { href: '/graphing-calculator/', text: 'Graphing Calculator' },
    { href: '/ti-83/', text: 'TI-83 Plus' },
    { href: '/ged-calculator/', text: 'GED Calculator' },
    { href: '/naplex-calculator/', text: 'NAPLEX Calculator' },
    { href: '/calculators/', text: 'All Calculators' },
    { href: '/about/', text: 'About' },
    { href: '/', text: '🇬🇧 English ✓' },
    { href: '/fr/ti-30xs/', text: '🇫🇷 Français' },
    { href: '/es/ti-30xs/', text: '🇪🇸 Español' },
  ];

  const expectedEnFooter = [
    { href: '/', text: 'TI-30XS MultiView' },
    { href: '/ti-85/', text: 'TI-85' },
    { href: '/ti-84/', text: 'TI-84 Plus' },
    { href: '/ti-nspire/', text: 'TI-Nspire CX' },
    { href: '/ti-30xa/', text: 'TI-30XA' },
    { href: '/ti-30xiis/', text: 'TI-30X IIS' },
    { href: '/calculators/', text: 'All Calculators' },
    { href: '/graphing-calculator/', text: 'Graphing Calculator' },
    { href: '/ti-83/', text: 'TI-83 Plus' },
    { href: '/ged-calculator/', text: 'GED Calculator' },
    { href: '/naplex-calculator/', text: 'NAPLEX Calculator' },
    { href: '/guides/sat-act-calculator-policy/', text: 'SAT &amp; ACT Calculator Policy' },
    { href: '/guides/ap-exam-calculator-policy/', text: 'AP Exam Calculator Policy' },
    { href: '/guides/ti-30xs-vs-ti-30x-iis-vs-ti-30xa/', text: 'TI-30 Comparison Guide' },
    { href: '/about/', text: 'About' },
    { href: '/privacy/', text: 'Privacy Policy' },
    { href: '/terms/', text: 'Terms of Use' },
    { href: '/contact/', text: 'Contact' },
    { href: 'https://launchtory.com/projects/scientificcalc-org', text: 'Scientific Calculator Online on Launchtory' },
  ];

  const homeHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const headerMatch = homeHtml.match(/<header\b[\s\S]*?<\/header>/i);
  const footerMatch = homeHtml.match(/<footer\b[\s\S]*?<\/footer>/i);
  const hubMatch = homeHtml.match(/<nav\b[^>]*aria-label="Choose your calculator"[\s\S]*?<\/nav>/i);
  assert.ok(headerMatch && footerMatch && hubMatch);

  assert.deepEqual(extractLinks(headerMatch[0]), expectedEnHeader);
  assert.deepEqual(extractLinks(footerMatch[0]), expectedEnFooter);
  assert.deepEqual(extractLinks(hubMatch[0]), [
    { href: '/', text: 'TI-30XS · here' },
    { href: '/ti-85/', text: 'TI-85 · engineering' },
    { href: '/ti-84/', text: 'TI-84 Plus · graphing' },
    { href: '/ti-nspire/', text: 'TI-Nspire · color' },
    { href: '/ti-30xa/', text: 'TI-30XA · basic' },
    { href: '/ti-30xiis/', text: 'TI-30X IIS' },
    { href: '/graphing-calculator/', text: 'Graphing · Y= plot' },
    { href: '/ti-83/', text: 'TI-83 · graphing' },
    { href: '/ged-calculator/', text: 'GED · exam' },
    { href: '/naplex-calculator/', text: 'NAPLEX · pharmacy' },
  ]);

  for (const localizedRel of ['fr/ti-85/index.html', 'es/ti-30xs/index.html']) {
    const locHtml = fs.readFileSync(path.join(distDir, localizedRel), 'utf8');
    const locFooter = locHtml.match(/<footer\b[\s\S]*?<\/footer>/i);
    assert.ok(locFooter);
    const locFooterHrefs = extractLinks(locFooter[0]).map((l) => l.href);
    assert.ok(!locFooterHrefs.includes('/guides/ti-30xs-vs-ti-30x-iis-vs-ti-30xa/'));
  }
});

test('Homepage guide section renders proper H2 -> H3 hierarchy and concise Google-compliant anchor texts', () => {
  const homeHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const sectionMatch = homeHtml.match(/<section\b[^>]*aria-labelledby="home-guides-heading"[\s\S]*?<\/section>/i);
  assert.ok(sectionMatch, 'index.html must render #home-guides-heading section');

  const section = sectionMatch[0];
  assert.ok(!/^<section\b[^>]*\bseo-section\b/i.test(section), 'Guide card grid must not use .seo-section (which sets position:relative on h3 and traps after:inset-0)');
  assert.match(section, /<h2\b[^>]*id="home-guides-heading"[^>]*>Calculator Comparison &amp; Exam Rules<\/h2>/);
  const headingTags = [...section.matchAll(/<(h[1-6])\b/gi)].map((m) => m[1].toLowerCase());
  assert.deepEqual(headingTags, ['h2', 'h3', 'h3', 'h3'], 'Guide section heading order must be H2 followed by three H3s');

  const links = extractLinks(section);
  assert.deepEqual(links, [
    { href: '/guides/ti-30xs-vs-ti-30x-iis-vs-ti-30xa/', text: 'TI-30XS vs TI-30X IIS vs TI-30XA' },
    { href: '/guides/sat-act-calculator-policy/', text: 'SAT &amp; ACT Calculator Policy (2026–2027)' },
    { href: '/guides/ap-exam-calculator-policy/', text: 'AP Exam Calculator Policy by Course' },
  ]);
  for (const link of links) {
    assert.ok(link.text.split(/\s+/).length <= 8, `Homepage guide anchor "${link.text}" must stay concise (<=8 words)`);
  }
});

test('Trust pages, Clarity full-container masking, and sanitized analytics payloads pass verification', () => {
  const privacyHtml = fs.readFileSync(path.join(distDir, 'privacy/index.html'), 'utf8');
  const contactHtml = fs.readFileSync(path.join(distDir, 'contact/index.html'), 'utf8');
  const aboutHtml = fs.readFileSync(path.join(distDir, 'about/index.html'), 'utf8');
  const ti84Html = fs.readFileSync(path.join(distDir, 'ti-84/index.html'), 'utf8');

  assert.ok(privacyHtml.includes('https://adssettings.google.com/'));
  assert.ok(privacyHtml.includes('https://www.aboutads.info/choices/'));
  assert.ok(privacyHtml.includes('mailto:contact@scientificcalc.org'));
  assert.ok(privacyHtml.includes('<!--email_off-->'), 'privacy.html must wrap mailto in <!--email_off--> against Cloudflare Scrape Shield');
  assert.ok(contactHtml.includes('mailto:contact@scientificcalc.org'));
  assert.ok(contactHtml.includes('<!--email_off-->'), 'contact.html must wrap mailto in <!--email_off--> against Cloudflare Scrape Shield');
  assert.ok(!contactHtml.includes('Please enable JavaScript to view our contact email'));
  assert.ok(aboutHtml.includes('mailto:contact@scientificcalc.org'));
  assert.ok(aboutHtml.includes('<!--email_off-->'), 'about.html must wrap mailto in <!--email_off--> against Cloudflare Scrape Shield');

  // Outer Calculator and GraphingPanel SSR HTML must both carry data-clarity-mask="true"
  const maskHits = ti84Html.match(/data-clarity-mask="true"/g) ?? [];
  assert.ok(maskHits.length >= 2, 'TI-84 page must mask both outer Calculator and outer GraphingPanel');

  const astroDir = path.join(distDir, '_astro');
  const jsBundles = fs.readdirSync(astroDir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(astroDir, f), 'utf8'))
    .join('\n');

  assert.ok(jsBundles.includes('key_group'), 'Calculator bundle must emit coarse key_group');
  assert.ok(!jsBundles.includes('value_len'), 'Calculator bundle must not emit value_len on result_copy');
});

test('Analytics inline guard runs first and fails closed even when localStorage throws on ?qa=1', () => {
  const homeHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const headMatch = homeHtml.match(/<head\b[\s\S]*?<\/head>/i);
  assert.ok(headMatch);

  const inlineScripts = [...headMatch[0].matchAll(/<script\b(?![^>]*\bsrc=)(?![^>]*application\/ld\+json)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1]);
  assert.ok(inlineScripts.length >= 1, 'Expected inline analytics guard script in <head>');
  const guardScript = inlineScripts[0];
  assert.ok(guardScript.includes('__scicalc_analytics_allowed'), 'First inline <head> script must set __scicalc_analytics_allowed');

  function runGuard(opts: { hostname: string; search?: string; webdriver?: boolean; throwStorage?: boolean; stored?: string }) {
    const store = new Map<string, string>();
    if (opts.stored) store.set('scicalc_qa_ignore', opts.stored);
    const localStorageMock = {
      getItem(k: string) {
        if (opts.throwStorage) throw new Error('SecurityError');
        return store.get(k) ?? null;
      },
      setItem(k: string, v: string) {
        if (opts.throwStorage) throw new Error('SecurityError');
        store.set(k, v);
      },
      removeItem(k: string) {
        if (opts.throwStorage) throw new Error('SecurityError');
        store.delete(k);
      },
    };
    const win: Record<string, unknown> = {};
    const ctx = vm.createContext({
      window: win,
      URLSearchParams,
      Boolean,
      location: { hostname: opts.hostname, search: opts.search ?? '' },
      navigator: { webdriver: Boolean(opts.webdriver) },
      localStorage: localStorageMock,
    });
    vm.runInContext(guardScript, ctx);
    return win.__scicalc_analytics_allowed;
  }

  assert.equal(runGuard({ hostname: 'scientificcalc.org' }), true);
  assert.equal(runGuard({ hostname: 'localhost' }), false);
  assert.equal(runGuard({ hostname: 'scientificcalc.org', webdriver: true }), false);
  assert.equal(runGuard({ hostname: 'scientificcalc.org', search: '?qa=1' }), false);
  assert.equal(runGuard({ hostname: 'scientificcalc.org', search: '?qa=1', throwStorage: true }), false);
  assert.equal(runGuard({ hostname: 'scientificcalc.org', search: '?scicalc_qa=1', throwStorage: true }), false);
  assert.equal(runGuard({ hostname: 'scientificcalc.org', stored: '1' }), false);
  assert.equal(runGuard({ hostname: 'scientificcalc.org', search: '?qa=0', stored: '1' }), true);
});

test('SEO-safe internal link topology: localized ES/FR stay locale-pure without English BreadcrumbList parent, fragments resolve, and 3 guides form a closed triangle', () => {
  const files = walkHtml(distDir).filter((f) => path.basename(f) !== '404.html');

  function fileToRoute(f: string): string {
    const rel = path.relative(distDir, f).replace(/\\/g, '/');
    if (rel === 'index.html') return '/';
    return '/' + rel.replace(/index\.html$/, '');
  }

  function decodeEntities(s: string): string {
    return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  }

  const pageIds = new Map<string, Set<string>>();
  for (const file of files) {
    const route = fileToRoute(file);
    const html = fs.readFileSync(file, 'utf8');
    pageIds.set(route, new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])));
  }

  const bodyOut = new Map<string, Array<{ href: string; pathOnly: string; fragment: string; text: string }>>();

  for (const file of files) {
    const route = fileToRoute(file);
    const html = fs.readFileSync(file, 'utf8');

    // Check JSON-LD BreadcrumbList hygiene
    const ldMatches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
    let ldItems: Array<{ position: number; name: string; item: string }> | null = null;
    for (const m of ldMatches) {
      const parsed = JSON.parse(m[1]);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const obj of arr) {
        if (obj['@type'] === 'BreadcrumbList') {
          ldItems = obj.itemListElement.map((it: { position: number; name: string; item: string }) => ({
            position: it.position,
            name: it.name,
            item: it.item,
          }));
        }
      }
    }

    // Localized ES/FR pages must NOT claim English /calculators/ as parent in JSON-LD BreadcrumbList
    if (route.startsWith('/es/') || route.startsWith('/fr/')) {
      assert.ok(ldItems && ldItems.length === 2, `${route} JSON-LD BreadcrumbList must remain native 2-item trail`);
      assert.ok(!ldItems.some((it) => it.item.endsWith('/calculators/')), `${route} JSON-LD must not parent under English /calculators/`);
    }

    const mainMatch = html.match(/<main\b[\s\S]*?<\/main>/i);
    assert.ok(mainMatch, `${route} missing <main>`);
    let bodyHtml = mainMatch[0];

    const hubMatch = bodyHtml.match(/<nav\b[^>]*aria-label="(?:Choose your calculator|Choisissez votre calculatrice|Elige tu calculadora)"[\s\S]*?<\/nav>/i);
    if (hubMatch) bodyHtml = bodyHtml.replace(hubMatch[0], '');

    const bcMatch = bodyHtml.match(/<nav\b[^>]*aria-label="Breadcrumb"[\s\S]*?<\/nav>/i);
    if (bcMatch) {
      // All 3 /guides/* pages must have exact 1:1 3-item HTML <-> JSON-LD BreadcrumbList parity
      if (route.startsWith('/guides/')) {
        const bcInner = bcMatch[0].replace(/^<nav\b[^>]*>|<\/nav>$/gi, '');
        const visibleItems = bcInner.split(/<span\b[^>]*>\/<\/span>/i).map((part, idx) => {
          const aMatch = part.match(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
          const name = decodeEntities((aMatch ? aMatch[2] : part).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
          const itemUrl = aMatch ? `https://scientificcalc.org${aMatch[1]}` : `https://scientificcalc.org${route}`;
          return { position: idx + 1, name, item: itemUrl };
        });
        assert.deepEqual(ldItems, visibleItems, `${route} guide Breadcrumb must match JSON-LD 1:1`);
      }
      bodyHtml = bodyHtml.replace(bcMatch[0], '');
    }

    const links = extractLinks(bodyHtml)
      .filter((l) => l.href.startsWith('/') || l.href.startsWith('#') || l.href.startsWith('https://scientificcalc.org'))
      .map((l) => {
        const relHref = l.href.replace(/^https:\/\/scientificcalc\.org/, '') || '/';
        const [rawPath, frag = ''] = relHref.split('#');
        const pathOnly = rawPath || route;
        return { href: l.href, pathOnly, fragment: frag, text: l.text };
      });

    bodyOut.set(route, links);
    for (const l of links) {
      assert.ok(pageIds.has(l.pathOnly), `${route} links to non-existent internal route ${l.pathOnly}`);
      if (l.fragment) {
        assert.ok(pageIds.get(l.pathOnly)?.has(l.fragment), `${route} links to missing fragment #${l.fragment} on ${l.pathOnly}`);
      }
      if (l.pathOnly === '/ged-calculator/') {
        assert.notEqual(l.text, 'TI-30XS MultiView', `${route} must not use homepage model anchor "TI-30XS MultiView" for /ged-calculator/`);
      }
    }

    if (route.startsWith('/es/')) {
      assert.ok(links.length >= 3, `${route} must have >=3 Spanish body/sidebar links`);
      for (const l of links) {
        assert.ok(l.pathOnly.startsWith('/es/'), `${route} body link ${l.href} leaked outside /es/`);
      }
    }
    if (route.startsWith('/fr/')) {
      assert.ok(links.length >= 3, `${route} must have >=3 French body/sidebar links`);
      for (const l of links) {
        assert.ok(l.pathOnly.startsWith('/fr/'), `${route} body link ${l.href} leaked outside /fr/`);
      }
    }
  }

  const guides = [
    '/guides/sat-act-calculator-policy/',
    '/guides/ap-exam-calculator-policy/',
    '/guides/ti-30xs-vs-ti-30x-iis-vs-ti-30xa/',
  ];
  for (const g1 of guides) {
    const targets = new Set((bodyOut.get(g1) ?? []).map((l) => l.pathOnly));
    for (const g2 of guides) {
      if (g1 !== g2) assert.ok(targets.has(g2), `Guide ${g1} must cross-link to sibling guide ${g2}`);
    }
  }

  // Homepage sidebar remains lean (5 items, no duplicate /ti-nspire/ or /ti-30xiis/ dilution)
  const homeBodyTargets = new Set((bodyOut.get('/') ?? []).map((l) => l.pathOnly));
  assert.ok(!homeBodyTargets.has('/ti-nspire/'), 'Homepage body/sidebar must not add duplicate /ti-nspire/ link');
  assert.ok(!homeBodyTargets.has('/ti-30xiis/'), 'Homepage body/sidebar must not add duplicate /ti-30xiis/ link');

  const llmsTxt = fs.readFileSync(path.join(distDir, 'llms.txt'), 'utf8');
  assert.ok(llmsTxt.includes('https://scientificcalc.org/contact/'), 'llms.txt must list /contact/');
});
