const fs = require('node:fs');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');

const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const name = 'SAG V1 desktop smoke';
const title = '甲醇供应链测试';
const event = '甲醇制烯烃产业链测试事件';
const entity = '乙烯';
const sulfuricAcid = 'Sulphuric acid';
const sulfuricAcidStandardName = '硫酸';
const preference = 'sag-desktop-smoke';
const chunksPerFile = 30;
const graphBatchSize = 48;
const entities = [
  { type: '原料', name: '测试甲醇', description: 'MTO 工艺原料' },
  { type: '产品', name: entity, description: 'MTO 工艺产品' },
  { type: '产品', name: sulfuricAcid, description: '无机酸节点别名匹配样例' },
  { type: '能源', name: '天然气' },
  { type: '原料气', name: '天然气' },
  { type: '终端行业', name: '天然气' },
];
// More than one batch per document, with overlapping entities in different orders.
const fixtures = Array.from({ length: 3 }, (_, fileIndex) => ({
  title: `${title} ${fileIndex + 1}`,
  chunks: Array.from({ length: chunksPerFile }, (_, chunkIndex) => ({
    key: String(chunkIndex + 1),
    heading: `甲醇工艺 ${chunkIndex + 1}`,
    content: '甲醇通过 MTO 工艺生产乙烯和丙烯。',
    event: {
      title: event,
      content: '甲醇通过 MTO 工艺生产乙烯和丙烯。',
      keywords: ['甲醇', 'MTO'],
      category: chunkIndex % 2 ? '工艺' : '应用',
      entities: fileIndex % 2 ? [...entities].reverse() : entities
    }
  }))
}));

async function until(predicate, message) {
  for (let i = 0; i < 120; i++) {
    const result = await predicate();
    if (result) return result;
    await delay(250);
  }
  throw new Error(message);
}

async function smoke(contents, origin, profile, mode, desktopTask) {
  const unauthenticated = await fetch(origin + '/api/projects', { signal: AbortSignal.timeout(5000) });
  assert.equal(unauthenticated.status, 401, 'Direct HTTP must require a desktop token');

  const evaluate = (fn, ...args) => contents.executeJavaScript(
    `(${fn})(${args.map(arg => JSON.stringify(arg)).join(',')})`
  ).catch(err => { console.error('Failed renderer check',String(fn).slice(0,250)); throw err; });
  const api = (url, options = null, status = 200) => evaluate(async (url, options, status) => {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
    if (response.status !== status) throw new Error(`${url}: ${response.status} ${await response.text()}`);
    return response.json();
  }, url, options, status);


  if(mode==='library'){
    await until(()=>evaluate(()=>document.querySelectorAll('.chem-workspace-tabs button').length===5),'Books tab unavailable');
    const fixture=fs.readFileSync(path.join(profile,'sample.epub')).toString('base64');
    await evaluate(()=>document.querySelectorAll('.chem-workspace-tabs button')[2].click());
    await until(()=>evaluate(()=>Boolean(document.querySelector('.lib-page input[type=file]'))),'Missing EPUB input');
    await evaluate(b64=>{
      const bytes=Uint8Array.from(atob(b64),s=>s.charCodeAt(0));
      const transfer=new DataTransfer();
      transfer.items.add(new File([bytes],'sample.epub',{type:'application/epub+zip'}));
      const el=document.querySelector('.lib-page input[type=file]');
      el.files=transfer.files;el.dispatchEvent(new Event('change',{bubbles:true}))
    },fixture);
    await until(()=>evaluate(()=>!!document.querySelector('.lib-book')),'Native book import failed');
    const hit=(await api('/api/library/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:'原书测试'})})).rows[0];
    assert(hit?.match==='原书测试');
    await evaluate(hit=>window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'read',at:hit}})),hit);
    await until(()=>evaluate(()=>document.querySelector('article mark')?.textContent==='原书测试'&&document.querySelector('article img')?.naturalWidth>0),'Native book highlighter/image missing');
    await evaluate(()=>window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'chain',term:'纯碱'}})));
    await until(()=>evaluate(()=>document.querySelector('.lib-canvas img')?.naturalWidth>0),'SVG failed to render');
    assert(await evaluate(()=>window.atlasDesktop.chainModel('status').then(r=>!r.hasKey&&r.base==='https://apihub.chem-cloud.cn/v1')));
    assert(await evaluate(()=>document.querySelectorAll('.pn-paper button').length>25));
    await evaluate(()=>document.querySelectorAll('.pn-switch button')[1].click());
    await until(()=>evaluate(()=>document.querySelector('.pn-article h1')?.textContent==='纯碱产业链'),'Wiki unavailable');
    assert((await api('/api/library/maps')).maps.length>=30);
    fs.writeFileSync(path.join(profile,'smoke-library.ok'),'passed');return
  }

  if (mode === 'graph') {
    await graphStress(contents, evaluate, api);
    fs.writeFileSync(path.join(profile, 'smoke-graph.ok'), origin + '\n');
    return;
  }

  await until(() => evaluate(() => document.querySelector('#root')?.childElementCount), 'V1 frontend did not mount');
  await until(() => evaluate(() => Boolean(document.querySelector('.chain-atlas-index'))), 'Chain atlas did not open on startup');
  const startup = await evaluate(() => ({
    tabs: [...document.querySelectorAll('.chem-workspace-tabs button')].map(button => button.textContent.trim()),
    active: document.querySelector('.chem-workspace-tabs [aria-current="page"]')?.textContent.trim(),
    dark: document.documentElement.classList.contains('dark'),
    sidebarChat: /新建对话|New chat/.test(document.querySelector('.chem-sidebar').textContent)
  }));
  assert.ok([['产业链图谱', '知识资产', '原书库', '知识超图', 'MCP 接入'], ['Chain atlas', 'Assets', 'Books', 'Hypergraph', 'MCP connection']]
    .some(labels => startup.tabs.join() === labels.join()), 'Unexpected workspace tabs');
  assert.equal(startup.active, startup.tabs[0]);
  assert.equal(startup.sidebarChat, false);
  if (mode === 'write') {
    assert.equal(await evaluate(() => window.atlasDesktop.vectors('config')), null);
    await evaluate(() => document.querySelector('.move-new button:last-child').click());
    await until(() => evaluate(() => document.querySelector('dialog.move-dialog[open]')?.textContent.includes('导出项目整包')), 'Move dialog missing');
    await evaluate(() => document.querySelector('.move-switch button:last-child').click());
    await until(() => evaluate(() => document.querySelector('.move-dialog')?.textContent.includes('导入 DUMP')), 'SAG dump missing');
    await evaluate(() => document.querySelector('.move-dialog button[aria-label="关闭"]').click());
  }
  await evaluate(() => [...document.querySelectorAll('.chem-workspace-tabs button')].at(-1).click());
  await until(() => evaluate(() =>
    /^(MCP 接入|MCP connection)$/.test(document.querySelector('.chem-workspace-tabs [aria-current="page"]')?.textContent.trim()) &&
    document.querySelector('main pre')?.textContent.includes('"mcpServers"')
  ), 'Top navigation did not open the MCP configuration');
  const mcpPage = await evaluate(() => {
    const main = document.querySelector('main');
    const cards = [...main.querySelectorAll('article code')].map(el=>el.textContent);
    return {
      instructions: [...main.querySelectorAll('header p')].map(el => el.textContent.trim()),
      copyButton: [...main.querySelectorAll('button')].some(el => /^(复制配置|Copy config)$/.test(el.textContent.trim())),
      cards
    };
  });
  assert.equal(mcpPage.instructions.length, 1, 'Setup should have one instruction');
  assert.match(mcpPage.instructions[0], /ChemClaw/);
  assert.doesNotMatch(mcpPage.instructions[0], /WorkBuddy/);
  assert.ok(mcpPage.copyButton && ['sag_get_chain','sag_trace_source','sag_search_books'].every(n=>mcpPage.cards.includes(n)), 'The copy action and tool cards should be visible');
  assert.ok(await evaluate(() => {
    const sidebar = [...document.querySelectorAll('.chem-sidebar button[aria-pressed="true"]')]
      .find(button => /^(MCP 接入|MCP connection)$/.test(button.textContent.trim()));
    if (!sidebar) return false;
    sidebar.click();
    return true;
  }), 'Sidebar MCP entry did not reflect the active page');
  await until(() => evaluate(() => Boolean(document.querySelector('.chain-atlas-index'))),
    'Closing MCP from the sidebar did not restore the previous workspace');
  if (mode === 'write') assert.equal(startup.dark, true, 'A new profile should default to dark');
  await api('/api/mcp/sessions', null, 404);
  await api('/api/settings/ai', null, 404);
  await until(() => evaluate(() => {
    const button = document.querySelector('.chem-sidebar [aria-label="全局设置"], .chem-sidebar [aria-label="Global settings"]');
    if (!button?.getBoundingClientRect().width) {
      const visible = [...document.querySelectorAll('.chem-sidebar [aria-label="全局设置"], .chem-sidebar [aria-label="Global settings"]')]
        .find(item => item.getBoundingClientRect().width > 0);
      visible?.click();
      return Boolean(visible);
    }
    button.click();
    return true;
  }), 'Global settings did not open');
  await until(() => evaluate(() => [...document.querySelectorAll('h2')].some(title => /应用设置|App settings/.test(title.textContent))), 'Settings did not render');
  assert.ok(await evaluate(() => {
    const fields=document.querySelectorAll('input[type="password"]');
    return fields.length===1 && fields[0].getAttribute('aria-label')==='APIHub 密钥' && fields[0].value==='' && fields[0].autocomplete==='off'
  }), 'Settings must only contain a blank APIHub credential input');
  await evaluate(() => [...document.querySelectorAll('main button')].find(button => /^(返回|Back)$/.test(button.textContent.trim())).click());

  if (mode === 'write') {
    const headers = { 'Content-Type': 'application/json' };
    const { project: rawProject } = await api('/api/projects', {
      method: 'POST', headers, body: JSON.stringify({ name: '原文导入验证' })
    }, 201);
    const { job } = await api('/api/documents/upload/jobs', {
      method: 'POST', headers, body: JSON.stringify({
        sourceId: rawProject.id,
        fileName: '原文入库.md',
        content: '# 验证切片\n\n数据库检索测试专用关键词。',
      })
    }, 202);
    const completed = await until(async () => {
      const { job: current } = await api(`/api/documents/upload/jobs/${job.id}`);
      if (current.status === 'FAILED') throw new Error(current.error ?? 'Plain-text import failed');
      return current.status === 'COMPLETED' ? current : undefined;
    }, 'Plain-text import did not complete');
    assert.equal(completed.eventCount, 0);
    const rawMatches = await api('/api/knowledge/search', {
      method: 'POST', headers, body: JSON.stringify({ projectId: rawProject.id, query: '测试专用关键词' })
    });
    assert.ok(rawMatches.matches.some(match => match.kind === 'chunk'));
    await api(`/api/projects/${rawProject.id}?permanent=true`, { method: 'DELETE' });
  }
  const baseline = path.join(profile, 'smoke-records.json');
  const { projects } = await api('/api/projects');
  let project = projects.find(item => item.name === name);
  let imported;

  if (mode === 'read') {
    const records = JSON.parse(fs.readFileSync(baseline, 'utf8'));
    assert.equal(project?.id, records.projectId, 'Project ID changed across restart');
    assert.equal(await evaluate(key => localStorage.getItem(key), preference), 'saved', 'Browser storage was lost');
    imported = records.imported;
  } else {
    if (mode === 'upgrade') {
      assert.ok(project, 'The older installation project did not survive the upgrade');
    } else {
      assert.equal(projects.length, 0, 'New installation database was not empty');
      ({ project } = await api('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      }, 201));
    }

    imported = await Promise.all(fixtures.map(async fixture => {
      const params = new URLSearchParams({ sourceId: project.id, fileName: fixture.title + '.json', format: 'json' });
      const { job } = fixture === fixtures[0]
        ? await evaluate(async (url, fixture) => {
          const documents = [{
            ...fixture,
            chunks: fixture.chunks.map(({ event, ...chunk }) => ({ ...chunk, events: [event] })),
            eventsWithoutChunk: []
          }, {
            title: '未提取事件的书籍',
            sourceName: '原文卷',
            sourceType: 'book',
            content: '这份资料只有原文。',
            chunks: [{ id: '1', heading: '原文章节', content: '这份资料只有原文。', events: [] }],
            eventsWithoutChunk: []
          }];
          // The V2 envelope also crosses the legacy Fastify 64 MiB request limit.
          const body = new Blob([
            '\uFEFF',
            ...Array(65).fill(' '.repeat(1024 ** 2)),
            JSON.stringify({ schemaVersion: 1, project: { name: 'V2 export' }, documents })
          ], { type: 'application/octet-stream' });
          const response = await fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(90000) });
          if (response.status !== 202) throw new Error('Large V2 import: ' + response.status + ' ' + await response.text());
          return response.json();
        }, '/api/documents/import-structured/file/jobs?' + params, fixture)
        : await api('/api/documents/import-structured/file/jobs?' + params, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(fixture)
        }, 202);
      const completed = await until(async () => {
        const { job: current } = await api('/api/documents/import-structured/jobs/' + job.id);
        if (current.status === 'FAILED') throw new Error(fixture.title + ': ' + current.error);
        return current.status === 'COMPLETED' && current;
      }, fixture.title + ' import timed out');
      assert.ok(completed.documentId, 'Import did not return a document ID');
      const largeExport = fixture === fixtures[0];
      assert.equal(completed.documentCount, largeExport ? 2 : 1, 'Large export must preserve its document boundaries');
      assert.equal(completed.chunkCount, chunksPerFile + Number(largeExport), 'Chunks missing from imported document');
      assert.equal(completed.eventCount, chunksPerFile, 'Events missing from imported document');
      return { id: completed.documentId, title: fixture.title };
    }));
    await verifyMultiBookImport(api);
    await evaluate(key => localStorage.setItem(key, 'saved'), preference);
    contents.reload();
    await until(() => evaluate(() => {
      const tab = Array.from(document.querySelectorAll('.chem-workspace-tabs button'))
        .find(item => /^(知识资产|Assets)$/.test(item.textContent.trim()));
      if (!tab || tab.disabled) return false;
      tab.click();
      return true;
    }), 'Could not open the knowledge assets tab');
    await until(() => evaluate(title => {
      const row = Array.from(document.querySelectorAll('.chem-assets-rail button'))
        .find(item => item.textContent.includes(title));
      if (!row) return false;
      row.click();
      return true;
    }, imported[0].title), 'The large package document was not visible in the asset list');
    const assetActions = await evaluate(() => [...document.querySelectorAll('main button')]
      .map(button => button.textContent.trim()));
    assert.ok(assetActions.some(label => /^(导入 JSON \/ CSV \/ MD 结构化数据|Import JSON \/ CSV \/ MD structured data)$/.test(label)));
    assert.ok(!assetActions.some(label => /^(添加文档|Add document)$/.test(label)));
    await until(() => evaluate(() => {
      const button = Array.from(document.querySelectorAll('.chem-assets-rail button'))
        .find(item => /^(重命名|Rename)$/.test(item.textContent.trim()));
      if (!button) return false;
      button.click();
      return true;
    }), 'Could not invoke document rename');
    imported[0].title += '（已重命名）';
    await until(() => evaluate(title => {
      const input = document.querySelector('dialog[open] #rename-document-input');
      if (!input) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, title);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }, imported[0].title), 'The renderer did not open the rename dialog');
    await evaluate(() => document.querySelector('dialog[open] button[type=submit]').click());
    await until(() => evaluate(title => !document.querySelector('dialog[open]') &&
      document.querySelector('.chem-assets-rail')?.textContent.includes(title), imported[0].title),
    'The updated title was not shown in the knowledge assets');
    assert.equal(await evaluate(()=>Boolean(document.querySelector('main table tfoot, .platform-ledger') ||
      /中台入库管理|SAG 数据库规模|Platform ledger|SAG database size/.test(document.querySelector('main').textContent))),false);
    await api('/api/library/inventory',null,404);
    await api('/api/projects/'+project.id+'/platform',null,404);
    const before = (await api('/api/projects/' + project.id + '/stats')).stats;
    const testNames = ['删除验证甲', '删除验证乙'];
    const check = await api('/api/documents/import-structured', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceId: project.id, format: 'json', fileName: 'cleanup.json',
        content: JSON.stringify({ documents: testNames.map(title => ({
          title, chunks: [{ key: '1', heading: title, content: title + '检索用语', event: {
            title, category: '验证', entities: [{ type: '产品', name: '乙烯' }, { type: '验证', name: title }]
          } }]
        })) }) })
    }, 201);
    assert.equal(check.documentCount, 2);
    const mentions = (await api('/api/chain-atlas/mentions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, term: '检索用语' }) })).hits;
    assert.ok(mentions.some(hit => hit.kind === 'chunk'));
    await api('/api/documents/' + check.documentIds[0] + '/archive', {method: 'POST'});
    const active = (await api('/api/projects/' + project.id + '/stats')).stats;
    assert.equal(active.entityCount, before.entityCount + 1);
    await evaluate(() => document.querySelector('.chem-assets-rail label input[type=checkbox]').click());
    await until(() => evaluate(names => names.every(name => document.querySelector('.chem-assets-rail').textContent.includes(name)), testNames),
      'Archived fixture was missing');
    await evaluate(() => [...document.querySelectorAll('.chem-assets-rail button')]
      .find(b => /多选文档|Select multiple/.test(b.textContent)).click());
    await until(() => evaluate(names => names.every(name => document.querySelector('input[aria-label="' + name + '"]')), testNames), 'Missing multi-select checkboxes');
    for (const name of testNames) await evaluate(n => document.querySelector('input[aria-label="' + n + '"]').click(), name);
    await evaluate(() => {
      const confirm = window.confirm;
      try {
        window.confirm = text => text.includes('删除验证甲') && text.includes('删除验证乙');
        [...document.querySelectorAll('.chem-assets-rail button')].find(b => /永久删除|Delete forever/.test(b.textContent)).click();
      } finally { window.confirm = confirm; }
    });
    await until(() => evaluate(names => names.every(name => !document.querySelector('.chem-assets-rail').textContent.includes(name)), testNames),
      'Batch deletion did not finish');
    assert.deepEqual((await api('/api/projects/' + project.id + '/stats')).stats, before);
    console.log('Removed panels, archive, text mentions, shared entities and UI batch deletion passed.');

  }

  const { documents } = await api(`/api/projects/${project.id}/documents`);
  const withArchived = (await api(`/api/projects/${project.id}/documents?includeArchived=true`)).documents;
  assert.ok(!withArchived.some(d => ['删除验证甲', '删除验证乙'].includes(d.title)), 'Deleted test records returned');
  assert.equal(imported.length, fixtures.length);
  for (const doc of imported) {
    assert.ok(documents.some(item => item.id === doc.id && item.title === doc.title), 'Imported document missing: ' + doc.title);
  }
  const { graph } = await api(`/api/projects/${project.id}/graph`);
  assert.ok(graph.events.some(item => item.title === event && item.category === '工艺'), 'Imported event category missing from graph');
  assert.ok(graph.entities.some(item => item.name === entity), 'Imported entity missing from graph');
  assert.ok(graph.edges.length, 'Imported relationships missing from graph');

  if (mode !== 'read' && !documents.some(doc => doc.title === '检索范围回归')) {
    const asphaltFixture = {
      documents: [{ title: '检索范围回归', chunks: [
        { key: '1', heading: '铺路材料', content: '道路材料有独立实体记录。', event: {
          title: '道路铺面记录', category: '应用', entities: [{ type: '材料', name: '沥青' }]
        } },
        { key: '2', heading: '颜色目录', content: '包装颜色记录。', event: {
          title: '青色包装', category: '包装', entities: [{ type: '颜色', name: '青' }]
        } },
        { key: '3', heading: '建材目录', content: '这份总目录还顺带列举沥青。', event: {
          title: '通用建材目录', summary: '建材摘要', content: '建材记录', category: '目录', entities: [{ type: '建材', name: '建材目录' }]
        } },
        { key: '4', heading: '材料检测', content: '检测。', event: {
          title: '沥青检验报告', category: '检测', entities: [{ type: '机构', name: '材料实验室' }]
        } },
        { key: '5', heading: '工厂记录', content: '原料批次记录', event: {
          title: '工厂生产情况', summary: '产量记录', content: '库存记录提到沥青和正文专用词。', category: '库存',
          entities: [{ type: '工厂', name: '华东工厂' }]
        } },
        { key: '6', heading: '油品', content: '油品记录', event: {
          title: '炼厂记录', summary: '摘要提及沥青。', content: '原料供应', category: '货运',
          keywords: ['关键词专用词'], entities: [{ type: '工厂', name: '华南工厂' }]
        } },
      ] }]
    };
    await api('/api/documents/import-structured', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceId: project.id, format: 'json', fileName: 'graph-query.json', content: JSON.stringify(asphaltFixture) })
    }, 201);
  }
  const exactQuery = encodeURIComponent('沥青');
  const graphPath = `/api/projects/${project.id}/graph`;
  const asphalt = (await api(`${graphPath}?query=${exactQuery}`)).graph;
  assert.deepEqual(asphalt.events.map(item => item.title).sort(), ['沥青检验报告', '道路铺面记录', '通用建材目录', '工厂生产情况', '炼厂记录'].sort());
  const asphaltEntity = asphalt.entities.find(item => item.name === '沥青');
  assert.ok(asphalt.edges.some(edge => edge.entityId === asphaltEntity?.id), 'Exact graph search lost its matching entity');
  const { suggestions: asphaltSuggestions } = await api(`${graphPath}/suggestions?q=${exactQuery}`);
  assert.deepEqual(asphalt.events.map(item => item.matchField), ['title','entity','summary','content','chunk']);
  assert.ok(asphaltSuggestions.every(item => item.label.includes('沥青') || item.snippet?.includes('沥青')));
  assert.ok(asphaltSuggestions.some(item => item.kind === 'event' && item.matchField === 'content'));
  assert.ok(asphaltSuggestions.some(item => item.kind === 'chunk' && item.matchField === 'chunk'));
  const onlyKeywords = await api(graphPath + '?query=' + encodeURIComponent('关键词专用词') + '&page=1');
  assert.deepEqual(onlyKeywords.graph.events.map(e => e.matchField), ['keywords']);
  const onlyBody = await api(graphPath + '?query=' + encodeURIComponent('正文专用词') + '&page=1');
  assert.deepEqual(onlyBody.graph.events.map(e => e.matchField), ['content']);
  assert.ok(onlyBody.graph.entities.some(item => item.name === '华东工厂'));
  assert.ok(onlyBody.graph.events[0].matchedText.includes('正文专用词'));
  const assetSearch = await api('/api/chain-atlas/mentions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: project.id, term: '正文专用词', includeEntities: true })
  });
  assert.deepEqual(assetSearch.hits.map(hit => hit.id), [onlyBody.graph.events[0].id]);
  const assetPage = (kind, term, page) => api('/api/projects/' + project.id + '/asset-page', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, term, page })
  });
  const bodyPage = await assetPage('event','正文专用词',1);
  assert.deepEqual(bodyPage.events.map(hit => hit.id), [onlyBody.graph.events[0].id]);
  for (const kind of ['event','chunk']) {
    const first = await assetPage(kind, 'mto', 1);
    const last = await assetPage(kind, 'mto', Math.ceil(first.total / 10));
    assert.equal(first[kind+'s'].length,10);
    assert.equal(last[kind+'s'].length,first.total % 10 || 10);
    assert(!first.hits.some(x => last.hits.some(y => y.id === x.id)));
  }
  const mentionPage = (term, kind, page, documentId) => api('/api/chain-atlas/mentions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ projectId: project.id, term, kind, page, documentId })
  });
  for (const kind of ['event', 'chunk']) {
    const first = await mentionPage('mto', kind, 1);
    assert.ok(first.totals[kind] >= chunksPerFile * 3);
    assert.equal(first.hits.length, 20);
    const distinct = new Set(first.hits.map(hit => hit.id));
    let next = first;
    while (next.hasMore) {
      next = await mentionPage('mto', kind, next.page + 1);
      assert.ok(next.hits.length && next.hits.length <= 20);
      for (const hit of next.hits) {
        assert.equal(hit.kind, kind);
        assert.ok(!distinct.has(hit.id));
        distinct.add(hit.id);
      }
    }
    assert.equal(distinct.size, first.totals[kind]);
    assert.deepEqual((await mentionPage('mto', kind, 1)).hits, first.hits);
    assert.equal((await mentionPage('醇', kind, 1, imported[0].id)).totals[kind], 30);
  }
  const unlinked = await mentionPage('这份资料只有原文', 'chunk', 1);
  assert.ok(unlinked.hits.length);
  assert.equal((await mentionPage('%', 'chunk', 1)).totals.chunk, 0);
  console.log('Mixed graph recall, body-only event, unlinked chunks and complete text paging passed.');
  const noMatch = (await api(`${graphPath}?query=%25`)).graph;
  assert.equal(noMatch.events.length, 0, 'A literal percent sign must not match all events');

  const pagedGraph = async (params) =>
    (await api(graphPath + '?' + new URLSearchParams({ limit: '28', ...params }))).graph;
  const pageOne = await pagedGraph({ eventCategory: '工艺', page: '1' });
  const pageTwo = await pagedGraph({ eventCategory: '工艺', page: '2' });
  assert.ok(pageOne.eventPage.total > 28, 'Category fixture must fill two pages');
  assert.equal(pageOne.events.length, 28);
  assert.equal(pageTwo.eventPage.total, pageOne.eventPage.total);
  assert.ok(pageTwo.events.length && pageTwo.events.every(event => event.category === '工艺'));
  assert.ok(pageTwo.events.every(event => !pageOne.events.some(previous => previous.id === event.id)));
  const last = await pagedGraph({ eventCategory: '工艺', page: '99999' });
  assert.equal(last.eventPage.page, Math.ceil(pageOne.eventPage.total / 28));
  assert.equal(last.events.length, pageOne.eventPage.total - (last.eventPage.page - 1) * 28);
  const intersected = await pagedGraph({ query: '沥青', eventCategory: '检测', page: '1' });
  assert.equal(intersected.eventPage.total, 1);
  assert.equal(intersected.eventCategories.find(item => item.category === '检测')?.count, 1);
  assert.equal(intersected.eventCategories.find(item => item.category === '工艺'), undefined);
  assert.deepEqual(intersected.events.map(item => item.title), ['沥青检验报告']);

  const filteredGraph = async (eventFilter, entityIds) => (await api(graphPath, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventFilter, entityIds, page: 1, limit: graphBatchSize })
  })).graph;
  const included = await filteredGraph({ mode: 'include', categories: ['检测', '包装'] });
  assert.equal(included.eventPage.total, 2);
  assert.deepEqual([...new Set(included.events.map(item => item.category))].sort(), ['包装', '检测'].sort());
  const cleared = await filteredGraph({ mode: 'include', categories: [] });
  assert.equal(cleared.eventPage.total, 0);
  assert.ok(cleared.eventCategories.length > 0, 'Empty selection must retain the category choices');
  const excluded = await filteredGraph({ mode: 'exclude', categories: ['检测'] });
  assert.ok(excluded.events.every(item => item.category !== '检测'));
  const graphTarget = graph.entities.find(item => item.name === entity);
  const entityGraph = await filteredGraph({ mode: 'exclude', categories: [] }, [graphTarget.id]);
  assert.ok(entityGraph.eventPage.total > graphBatchSize, 'Entity fixture must be paginated');
  assert.ok(entityGraph.events.every(item => item.entityIds.includes(graphTarget.id)));
  const graphEntityPreview = await api(`/api/entities/${graphTarget.id}?eventLimit=${graphBatchSize}`);
  assert.equal(graphEntityPreview.entity.eventCount, entityGraph.eventPage.total);
  assert.equal(graphEntityPreview.events.length, graphBatchSize);

  await verifyLibraryMcp(api, profile, project, event, asphaltEntity?.id);
  const graphModeButton = label => evaluate(label => {
    const button = [...document.querySelectorAll('[role="group"] button')]
      .find(element => element.textContent.trim() === label);
    if (!button) return false;
    button.click();
    return true;
  }, label);
  await evaluate(() => localStorage.removeItem('sag:hypergraph:mode'));
  contents.reload();
  await until(() => evaluate(() => {
    const tab = [...document.querySelectorAll('.chem-workspace-tabs button')]
      .find(item => /^(知识超图|Hypergraph)$/.test(item.textContent.trim()));
    if (!tab || tab.disabled) return false;
    tab.click();
    return true;
  }), 'Could not open Hypergraph tab');
  const pagination = '.atlas-graph-page-controls';
  const pageIds = () => evaluate(selector => {
    const panel = document.querySelector(selector);
    const listButton = panel?.querySelector('button[aria-expanded]');
    if (listButton?.getAttribute('aria-expanded') === 'false') listButton.click();
    return [...(panel?.querySelectorAll('[data-graph-page-event]') ?? [])].map(item => item.dataset.graphPageEvent);
  }, pagination);
  const clickPageButton = (label) => evaluate((selector, pattern) => {
    const button = [...(document.querySelector(selector)?.querySelectorAll('button') ?? [])]
      .find(item => new RegExp(pattern).test(item.getAttribute('aria-label') || ''));
    if (button?.disabled || !button) return false;
    button.click();
    return true;
  }, pagination, label);
  const firstPageIds = await until(async () => {
    const ids = await pageIds();
    return ids.length === graphBatchSize ? ids : undefined;
  }, 'The page menu did not expose every event in the batch');
  assert.ok(await evaluate(() => {
    const options = [...document.querySelectorAll('[data-sag-entity-type-panel] [role="group"] button')];
    return /事件类型|Event types/.test(options[0]?.textContent) && options[0]?.getAttribute('aria-pressed') === 'true';
  }), 'The event types must be the default tab at the left');
  await evaluate(() => document.querySelector('.atlas-graph-page-counter').click());
  await evaluate(() => [...document.querySelectorAll('.atlas-orbital-tools button')]
    .find(button => /^(图谱全屏|Graph fullscreen)$/.test(button.getAttribute('aria-label'))).click());
  await until(() => evaluate(() => {
    const graph = document.querySelector('[data-graph-fullscreen="true"]');
    if (!graph) return false;
    const bounds = graph.getBoundingClientRect();
    return bounds.width >= innerWidth - 1 && bounds.height >= innerHeight - 1;
  }), 'Fullscreen did not fill the viewport with the graph');
  await pageIds();
  await evaluate(() => document.querySelector('[data-graph-page-event]')?.click());
  await until(() => evaluate(() => {
    const drawer = document.querySelector('[data-sag-detail-drawer]');
    if (!drawer) return false;
    const bounds = drawer.getBoundingClientRect();
    return drawer.contains(document.elementFromPoint(bounds.right - 18, bounds.top + 38));
  }), 'Event details should stay available above the fullscreen graph');
  await evaluate(() => [...document.querySelectorAll('[data-sag-detail-drawer] button')]
    .find(button => /^(关闭|Close)$/.test(button.textContent.trim()))?.click());
  await evaluate(() => [...document.querySelectorAll('.atlas-orbital-tools button')]
    .find(button => /^(退出图谱全屏|Exit graph fullscreen)$/.test(button.getAttribute('aria-label')))?.click());
  await until(() => evaluate(() => Boolean(document.querySelector('[data-graph-fullscreen="false"]'))),
    'Could not exit fullscreen back to the workspace');
  const supportsWebGL = await evaluate(() => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(context);
  });
  if (supportsWebGL) {
    await until(() => evaluate(() => [...document.querySelectorAll('[role="group"] button')]
      .some(button => button.textContent.trim() === '3D' && button.getAttribute('aria-pressed') === 'true')),
    'Knowledge hypergraph did not default to 3D');
    await until(() => evaluate(() => Boolean(document.querySelector('[data-graph-3d="ready"] canvas'))),
      '3D graph did not create a WebGL canvas');
    await until(() => evaluate(() => Boolean(document.querySelector(
      '[data-orbital-mode="plates"] .sag-orbital-label [data-event-category]'
    ))), '3D planet did not render imported event categories');
    await until(() => evaluate(() => {
      const count = document.querySelector('.atlas-orbital-legend span:last-child')?.textContent.match(/\d+/)?.[0];
      return Number(count) > 0;
    }), '3D planet should show related nodes on the outer orbit');
    await until(() => evaluate(size => [...document.querySelectorAll('.atlas-orbital-legend span')]
      .some(label => new RegExp('^(事件|Events) ' + size + '$').test(label.textContent)), graphBatchSize), 'The 3D render cap hid events on the current page');
    assert.ok(await clickPageButton('^(下一批事件|Next batch)$'));
    await until(async () => {
      const ids = await pageIds();
      return ids.length > 0 && ids.length <= graphBatchSize && ids.every(id => !firstPageIds.includes(id));
    }, 'The 3D next button did not load a disjoint database page');
    assert.ok(await clickPageButton('^(上一批事件|Previous batch)$'));
    await until(async () => (await pageIds()).join() === firstPageIds.join(), 'The previous page did not restore its original order');
    await holdNextDrawerFetch(evaluate, 'events');
    await evaluate(() => {
      const canvas = document.querySelector('[data-orbital-mode="plates"] canvas');
      if (!canvas) throw new Error('No orbital canvas to select');
      window.__sagOrbitCanvas = canvas;
      for (const key of ['ArrowRight', 'Enter']) canvas.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
    await until(() => evaluate(() => Boolean(document.querySelector('[data-sag-detail-state="loading"] [role="status"]'))),
      'The event drawer did not open while its request was held');
    await evaluate(() => window.__releaseDrawerFetch());
    await until(() => evaluate(() => Boolean(document.querySelector('[data-sag-detail-state="loaded"]'))),
      'The event drawer did not render the response');
    await delay(350);
    assert.ok(await evaluate(() => window.__sagOrbitCanvas === document.querySelector('[data-orbital-mode="plates"] canvas')),
      'Selecting an event replaced its WebGL canvas');
    await evaluate(() => Array.from(document.querySelectorAll('[data-sag-detail-drawer] button'))
      .find(button => /^(关闭|Close)$/.test(button.textContent.trim()))?.click());
    await until(() => evaluate(() => !document.querySelector('[data-sag-detail-drawer]')), '3D event drawer did not close');
    await holdNextDrawerFetch(evaluate, 'events');
    await evaluate(() => {
      for (const key of ['Escape', 'ArrowRight', 'Enter']) {
        window.__sagOrbitCanvas.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      }
    });
    await until(() => evaluate(() => Boolean(document.querySelector('[data-sag-detail-state="loading"]'))),
      'The second event did not open a drawer');
    await evaluate(() => [...document.querySelectorAll('[data-sag-detail-drawer] button')]
      .find(button => /^(关闭|Close)$/.test(button.textContent.trim())).click());
    assert.ok(await evaluate(() => window.__heldDrawerSignal.aborted), 'Closing the drawer did not cancel its outstanding request');
    await evaluate(() => window.__releaseDrawerFetch());
    await delay(150);
    assert.ok(await evaluate(() => !document.querySelector('[data-sag-detail-drawer]')),
      'A late response reopened a closed event drawer');
    await evaluate(() => [...document.querySelectorAll('.atlas-orbital-tools button')]
      .find(button => /切换到双轨道|Switch to dual orbit/.test(button.getAttribute('aria-label')))?.click());
    await until(() => evaluate(() => Boolean(document.querySelector('[data-orbital-mode="nodes"] canvas'))),
      '3D dual-orbit mode did not render');
    assert.ok(await evaluate(() => window.__sagOrbitCanvas === document.querySelector('[data-orbital-mode="nodes"] canvas')),
      'Switching 3D styles replaced the WebGL canvas');
    await evaluate(() => document.querySelector('[data-graph-canvas="orbital-3d"]')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await holdNextDrawerFetch(evaluate, 'entities');
    await until(() => selectGraphEntityByKeyboard(evaluate, entity), 'The fixture entity was not selectable in 3D');
    await until(() => evaluate(name => document.querySelector('[data-sag-detail-state="loading"] h2')?.textContent.trim() === name, entity),
      'The entity drawer did not show the selected entity before its response');
    await evaluate(() => window.__releaseDrawerFetch());
    await until(() => evaluate(() => Boolean(document.querySelector('[data-sag-detail-state="loaded"]'))),
      'The entity drawer did not load its related events');
    await until(() => evaluate(() => {
      const drawer = document.querySelector('[data-sag-detail-state="loaded"]');
      const more = [...(drawer?.querySelectorAll('button') ?? [])]
        .find(button => /^(显示更多事件|Show more events)$/.test(button.textContent.trim()));
      if (!more) return false;
      more.click();
      return true;
    }), 'The entity drawer cannot display the rest of its events');
    await until(() => evaluate(total => [...document.querySelectorAll('.atlas-graph-toolbar span')]
      .some(span => span.textContent.includes(String(total))), entityGraph.eventPage.total), '3D entity selection did not load its full linked event count');
    await until(async () => {
      const ids = await pageIds();
      return ids.length === graphBatchSize && ids.every(id => entityGraph.events.some(event => event.id === id));
    }, '3D entity selection did not render the first batch of its real linked events');
    await evaluate(() => [...document.querySelectorAll('[data-sag-detail-drawer] button')]
      .find(button => /^(关闭|Close)$/.test(button.textContent.trim()))?.click());
    assert.ok(await clickPageButton('^(下一批事件|Next batch)$'));
    await until(async () => {
      const ids = await pageIds();
      return ids.length > 0 && ids.every(id => !entityGraph.events.some(event => event.id === id));
    }, 'The entity graph did not load related events beyond the first batch');
    await evaluate(() => [...document.querySelectorAll('.atlas-graph-toolbar button')]
      .find(button => /退出关联事件视图|Exit linked events view/.test(button.getAttribute('aria-label')))?.click());
    await until(async () => (await pageIds()).join() === firstPageIds.join(), 'Closing entity scope did not restore the overview page');
    assert.ok(await graphModeButton('2D'), 'Could not return to 2D');
    await until(() => evaluate(() => !document.querySelector('[data-graph-3d]')), '3D scene was not released');
    console.log('WebGL2 graph mounted and released');
  }
  await until(() => graphModeButton('2D'), 'Could not select the original 2D view');
  await until(() => evaluate(event => [...document.querySelectorAll('.react-flow__node')].some(node =>
    node.textContent.includes(event) && node.getBoundingClientRect().width > 0), event), 'Original 2D did not render the imported event');
  assert.equal(await evaluate(() => document.querySelector('[data-graph-renderer] select')?.value), 'columns');
  assert.ok(await evaluate(() => {
    const toolbar = document.querySelector('.atlas-graph-toolbar');
    return toolbar && !/高频化工品|高关联事件|换一批|自动重排|全部事件分类|展示事件|重置|Shuffle|Reset/.test(toolbar.textContent);
  }), 'Removed hypergraph commands still render');
  assert.ok(await graphModeButton('事件类型') || await graphModeButton('Event types'), 'Left sidebar lacks event types');
  assert.ok(await evaluate(() => [...document.querySelectorAll('[data-sag-entity-type-panel] input[type="checkbox"]')]
    .every(input => input.checked)), 'All event categories should show as checked initially');
  await evaluate(() => [...document.querySelectorAll('[data-sag-entity-type-panel] button')]
    .find(button => /^(清空|Clear)$/.test(button.textContent.trim())).click());
  await until(() => evaluate(() => {
    const panel = document.querySelector('[data-sag-entity-type-panel]');
    const label = [...(panel?.querySelectorAll('label') ?? [])].find(item => item.querySelector('[title="检测"]'));
    const category = label?.querySelector('input');
    if (!category) return false;
    category.click();
    return true;
  }), 'Sidebar did not show a category from outside the initial viewport');
  await until(() => evaluate(() => {
    const labels = [...document.querySelectorAll('[data-graph-renderer="atlas-2d"] [data-event-category]')];
    return labels.length > 0 && labels.every(label => label.textContent === '检测');
  }), 'Event category filter did not replace the 2D graph');
  await evaluate(() => document.querySelector('[data-sag-entity-type-panel] span[title="包装"]')?.closest('label')?.querySelector('input')?.click());
  await until(() => evaluate(() => {
    const labels = [...document.querySelectorAll('[data-graph-renderer="atlas-2d"] [data-event-category]')];
    return labels.some(label => label.textContent === '检测') && labels.some(label => label.textContent === '包装');
  }), 'Multi-selection did not display both categories');
  await evaluate(() => [...document.querySelectorAll('[data-sag-entity-type-panel] button')]
    .find(button => /^(显示全部|Show all)$/.test(button.textContent.trim())).click());
  assert.ok(await evaluate(() => [...document.querySelectorAll('[data-sag-entity-type-panel] input[type="checkbox"]')]
    .every(input => input.checked)), 'Show all did not check every event category');
  const submitGraphQuery = query => evaluate(query => {
    const field = document.querySelector('input[placeholder="搜索切片、实体或事件"], input[placeholder="Search chunks, entities or events"]');
    if (!field) throw Error('Graph search missing');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, query);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }, query);
  await evaluate(() => [...document.querySelectorAll('[data-sag-entity-type-panel] button')]
    .find(button => /^(清空|Clear)$/.test(button.textContent.trim())).click());
  await submitGraphQuery('正文专用词');
  await until(() => evaluate(id =>
    [...document.querySelectorAll('.react-flow__node')].some(n => n.dataset.id === id) &&
    [...document.querySelectorAll('[data-sag-entity-type-panel] input[type="checkbox"]')].every(c => c.checked),
    onlyBody.graph.events[0].id), 'Event found only by content missing on 2D canvas after category change');
  await until(async () => (await pageIds()).join() === onlyBody.graph.events[0].id &&
    await evaluate(() => document.querySelector('[data-graph-page-event] mark')?.textContent === '正文专用词'),
    'Content-only search did not show the matching text');
  await evaluate(() => document.querySelector('.atlas-graph-page-counter').click());
  await submitGraphQuery('');
  await until(async () => (await pageIds()).join() === firstPageIds.join(), 'Clear search did not restore overview');
  await evaluate(() => document.querySelector('.atlas-graph-page-counter').click());
  console.log('Verified a content-only event on the 2D canvas and in the highlighted event list.');
  assert.ok(await graphModeButton('实体类型') || await graphModeButton('Entity types'), 'Left sidebar cannot switch to entity types');
  await evaluate(() => {
    window.__sagSmokeWebGL2 = Object.getOwnPropertyDescriptor(window, 'WebGL2RenderingContext');
    Object.defineProperty(window, 'WebGL2RenderingContext', { configurable: true, value: undefined });
  });
  assert.ok(await graphModeButton('3D'), 'Could not check 3D fallback');
  await until(() => evaluate(() => Array.from(document.querySelectorAll('[role="status"]'))
    .some(item => /已返回 2D|Returned to 2D/.test(item.textContent))), 'Missing 3D fallback message');
  await evaluate(() => {
    const original = window.__sagSmokeWebGL2;
    if (original) Object.defineProperty(window, 'WebGL2RenderingContext', original);
    else delete window.WebGL2RenderingContext;
    delete window.__sagSmokeWebGL2;
  });
  console.log('WebGL-unavailable fallback passed');
  await evaluate(() => {
    const tab = Array.from(document.querySelectorAll('.chem-workspace-tabs button'))
      .find(item => /^(产业链图谱|Chain atlas)$/.test(item.textContent.trim()));
    if (!tab) throw new Error('Missing chain atlas tab');
    tab.click();
  });
  const checkPill = async () => {
    await until(() => evaluate(() => Boolean(document.querySelector('.chain-atlas-tree .chain-atlas-match[data-subtopics]'))),
      'Missing subtopic pill');
    const title = await evaluate(() => {
      const b=document.querySelector('.chain-atlas-tree .chain-atlas-match[data-subtopics]');
      const style=getComputedStyle(b);
      if(style.cursor!=='pointer'||parseInt(style.borderRadius)<20||!Number(b.dataset.subtopics) || !b.closest('.atlas-actions').querySelector('button.lib-action')) throw Error('Missing pill style or count');
      const title=b.closest('.chain-atlas-row').querySelector('.chain-atlas-node-label').textContent;
      b.click();
      return title;
    });
    await until(()=>evaluate(title=>document.querySelector('dialog.atlas-references[open] h2')?.textContent===title,title),'Subtopic dialog did not open');
    await evaluate(()=>document.querySelector('dialog.atlas-references[open] [data-tab="subtopics"]').click());
    await until(()=>evaluate(()=>Boolean(document.querySelector('dialog.atlas-references[open] .atlas-topic-card .atlas-evidence'))),
      'Packaged topic evidence was not available');
    await evaluate(()=>document.querySelector('dialog.atlas-references[open] button[aria-label="关闭"],dialog.atlas-references[open] button[aria-label="Close"]').click());
    await until(()=>evaluate(()=>!document.querySelector('dialog.atlas-references[open]')),'Could not close subtopics');
  };
  await until(() => evaluate(() => {
    const heading = document.querySelector('.chain-atlas-index-heading')?.textContent ?? '';
    return /一次原料|Primary materials/.test(heading);
  }), 'Source tree did not open');
  await checkPill();
  assert.ok(await evaluate(() => {
    const tree = document.querySelector('.chain-atlas-tree');
    return tree.querySelectorAll('[aria-expanded="true"]').length === 8 &&
      tree.querySelector('.chain-atlas-children .chain-atlas-row') &&
      !tree.querySelector('.chain-atlas-children .chain-atlas-children');
  }), 'Source overview should show exactly two levels');
  await evaluate(() => document.querySelector('.chain-atlas-tree .chain-atlas-branch-count').click());
  await until(() => evaluate(() =>
    document.querySelector('.chain-atlas-tree .chain-atlas-row-main')?.getAttribute('aria-expanded') === 'false'
  ), 'Clicking an open row did not collapse it');
  await evaluate(() => {
    const row = document.querySelector('.chain-atlas-tree .chain-atlas-row-main');
    row.querySelector('.chain-atlas-branch-count').click();
  });
  await until(() => evaluate(() => {
    const row = document.querySelector('.chain-atlas-tree .chain-atlas-row-main');
    return row?.getAttribute('aria-expanded') === 'true' &&
      Boolean(row.closest('li').querySelector('.chain-atlas-children'));
  }), 'Clicking the far end of an atlas row did not expand it');
  const treeAction = label => evaluate(label => {
    const button = Array.from(document.querySelectorAll('.chain-atlas-section-actions button'))
      .find(item => item.textContent.trim() === label);
    if (!button || button.disabled) return false;
    button.click();
    return true;
  }, label);
  const atlasText = (chinese, english) => evaluate((chinese, english) =>
    Array.from(document.querySelectorAll('.chain-atlas-section-actions button'))
      .some(button => button.textContent.trim() === chinese) ? chinese : english,
  chinese, english);
  const closeTree = await atlasText('全部收起', 'Collapse all');
  await until(() => treeAction(closeTree), 'Source tree collapse action was unavailable');
  await evaluate(() => {
    document.querySelectorAll('.chain-atlas-tabs button')[1].click();
  });
  await until(() => evaluate(() => {
    const index = document.querySelector('.chain-atlas-index');
    const heading = document.querySelector('.chain-atlas-index-heading')?.textContent ?? '';
    return /行业门类|Industry sectors/.test(heading) &&
      index?.textContent.includes('制造业') &&
      !index.textContent.includes('原油及石油产品');
  }), 'Applications tree did not switch independently');
  const expandTree = await atlasText('全部展开', 'Expand all');
  assert.equal(await treeAction(expandTree), false, 'The application directory must open fully expanded');
  // Off-screen blocks are intentionally unmounted. Visit distant branches instead
  // of counting thousands of DOM elements in a single viewport.
  for (const [index, word] of [[3800, '氧化铁脱硫介质'], [3602, '苯并三氮唑']]) {
    await evaluate(index => {
      const blocks = document.querySelectorAll('.chain-atlas-tree > li[role=presentation]');
      blocks[Math.floor(index/32)].scrollIntoView({block:'center'});
    }, index);
    await until(() => evaluate(word => {
      const tree = document.querySelector('.chain-atlas-tree');
      return tree.textContent.includes(word) && !tree.querySelector('[aria-expanded="false"]');
    }, word), 'Missing deep application branch: ' + word);
  }
  assert.equal(await evaluate(() => document.querySelectorAll('.chain-atlas a[href], .chain-atlas-note, .chain-atlas-unmatched').length), 0,
    'Atlas should not display external links, explanatory notes, or unmatched notices');
  await until(() => treeAction(closeTree), 'Applications tree collapse action was unavailable');
  await until(() => evaluate(() => document.querySelectorAll('.chain-atlas-tree .chain-atlas-row-main[aria-expanded="true"]').length === 0),
    'Collapse all did not reset the applications track');
  await checkPill();
  console.log('Subtopic buttons open on both tracks.');
  await until(() => treeAction(expandTree), 'Applications tree expand action was unavailable');
  await until(() => evaluate(() => Boolean(document.querySelector('.chain-atlas-tree [aria-expanded="true"]'))), 'Applications did not re-expand');
  await until(() => treeAction(closeTree), 'Could not collapse the directory after expansion');
  if (mode === 'write') {
    await evaluate(() => window.dispatchEvent(new CustomEvent('atlas-library', {detail:{view:'chain',term:'纯碱'}})));
    const atTopic = (topic,full) => evaluate((topic,full) =>
      document.querySelector('.pn-tools>b')?.title === topic &&
      document.querySelector('.pn-host')?.classList.contains('pn-full') === full,topic,full);
    await until(() => atTopic('纯碱',false),'Could not open a chain diagram');
    for (const expected of ['true','false']) {
      await evaluate(() => document.querySelector('.pn-paper button[aria-label="二氧化碳"]').click());
      await until(() => evaluate(pressed => document.querySelector('.pn-paper button[aria-label="二氧化碳"]')
        ?.getAttribute('aria-pressed') === pressed,expected),'Click should toggle a diagram node');
    }
    const toggle = () => evaluate(() => document.querySelector('.pn-tools button:last-child').click());
    await toggle();
    await until(() => atTopic('纯碱',true),'Did not enter the fullscreen diagram workspace');
    for (const name of ['二氧化碳','尿素']) {
      await evaluate(name => {
        const node = Array.from(document.querySelectorAll('.pn-paper button')).find(b => b.getAttribute('aria-label') === name);
        node.click();
        node.dispatchEvent(new MouseEvent('dblclick', {bubbles:true, detail:2}));
      },name);
      await until(() => atTopic(name,true),'Diagram lost fullscreen during navigation to ' + name);
    }
    for (const name of ['二氧化碳','纯碱']) {
      await evaluate(() => document.querySelector('.pn-tools [aria-label="上一个专题"]').click());
      await until(() => atTopic(name,true),'Fullscreen back navigation failed');
    }
    await toggle();
    await until(() => atTopic('纯碱',false),'Could not exit fullscreen');
    await evaluate(() => document.querySelector('dialog.is-map .lib-dialogtop button').click());
    await until(() => evaluate(() => !document.querySelector('.pn-host')),'Diagram did not close');
    console.log('Diagram toggle, drilldown, fullscreen history and manual exit passed.');
  }
  const enterAtlasSearch = query => evaluate(query => {
    const input = document.querySelector('.chain-atlas-search input');
    if (!input) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, query);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }, query);
  await until(() => enterAtlasSearch('A-45-4520'), 'Applications search was unavailable');
  await until(() => evaluate(() => {
    const row = document.querySelector('.chain-atlas-results .chain-atlas-row-main');
    if (!row?.textContent.includes('生物质燃气生产和供应业')) return false;
    row.click();
    return true;
  }), 'Could not locate a new unmatched application branch');
  await until(() => evaluate(() => {
    const row = document.querySelector('.chain-atlas-tree .chain-atlas-row[data-focused="true"]');
    const primary = row?.querySelector('.chain-atlas-row-main');
    if (!primary || !row.querySelector('.chain-atlas-match:not([data-direct])')) return false;
    primary.click();
    return true;
  }), 'Unmatched application row could not expand');
  assert.equal(await evaluate(() => document.querySelectorAll('[data-sag-detail-drawer], .chain-atlas-unmatched').length), 0,
    'Expanding an unmatched row must not open a details drawer');
  await until(() => enterAtlasSearch('正文专用词'), 'Cannot search the atlas by event text');
  await until(() => evaluate(() => document.querySelector('.atlas-search-results .mention-result mark')?.textContent === '正文专用词'),
    'Content-only event did not surface in atlas search');
  await until(() => enterAtlasSearch('A-26-2611-01'), 'Sulfuric acid search was unavailable');
  await until(() => evaluate(() => {
    const match = document.querySelector('.chain-atlas-results .chain-atlas-match');
    if (!match) return false;
    match.click();
    return true;
  }), 'The sulfuric acid classification did not match its library entity');
  await until(() => evaluate(name => document.querySelector('dialog.atlas-references[open] h2')?.textContent.trim() === name,
    sulfuricAcidStandardName), 'The standard name did not resolve the imported English alias');
  {
    await until(() => evaluate(() => {
      const button = Array.from(document.querySelectorAll('dialog.atlas-references[open] button'))
        .find(item => /展开.*条原始记录|Expand.*original records/.test(item.textContent));
      if (!button) return false;
      button.click();
      return true;
    }), 'Aggregated detail did not offer original records');
    await until(() => evaluate(name => document.querySelector('dialog.atlas-references[open]')?.textContent.includes(name), sulfuricAcid),
      'Aggregated detail did not preserve the imported alias');
    await until(() => evaluate(() => {
      const category = document.querySelector('dialog.atlas-references[open] button[title="应用"]');
      if (!category) return false;
      category.click();
      return true;
    }), 'Aggregated detail did not offer the imported event category');
    await until(() => evaluate(() => /关联事件（\d+\/\d+）|Related events \(\d+\/\d+\)/
      .test(document.querySelector('dialog.atlas-references[open]')?.textContent ?? '')), 'Event category filtering did not update the count');
  }
  await evaluate(() => document.querySelector('dialog.atlas-references[open] [data-tab="original"]').click());
  await until(() => evaluate(() => !!document.querySelector('dialog.atlas-references[open] .mention-results[aria-busy="false"]')), 'Inline source text did not load');
  await evaluate(() => Array.from(document.querySelectorAll('dialog.atlas-references[open] button'))
    .find(button => /^(关闭|Close)$/.test((button.getAttribute('aria-label') || button.textContent).trim()))?.click());
  await until(() => evaluate(() => !document.querySelector('dialog.atlas-references[open]')), 'Entity drawer did not close');
  await evaluate(() => document.querySelectorAll('.chain-atlas-tabs button')[0].click());
  await until(() => evaluate(() => {
    const heading = document.querySelector('.chain-atlas-index-heading')?.textContent ?? '';
    return /一次原料|Primary materials/.test(heading);
  }), 'Source tree did not reopen');
  await until(() => enterAtlasSearch('天然气'), 'Natural gas search was unavailable');
  await until(() => evaluate(() => {
    const row = Array.from(document.querySelectorAll('.chain-atlas-results .chain-atlas-row'))
      .find(item => item.querySelector('.chain-atlas-node-label')?.textContent === '天然气');
    return row?.querySelectorAll('.chain-atlas-match').length === 1 &&
      /查看知识|View knowledge/.test(row.querySelector('.chain-atlas-match').textContent);
  }), 'Natural gas should have a single knowledge entry point');
  const gasBundle = await api('/api/chain-atlas/knowledge', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ names: ['天然气'], projectId: project.id })
  });
  assert.ok(gasBundle.entities.some(record => record.type === '终端行业'),
    'Original types must be retained inside the knowledge bundle');
  assert.equal(new Set(gasBundle.events.map(record => record.id)).size, gasBundle.events.length);
  const gasIds = gasBundle.entities.map(record => record.id);
  const compact = await api('/api/chain-atlas/entity-matches', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ names: ['天然气', ...Array.from({ length: 399 }, (_, i) => 'unused-' + i)], compact: true, projectId: project.id })
  });
  assert.ok(compact.matches.length > 0 && compact.matches.every(m => gasIds.includes(m.id) && m.term === '天然气'));
  assert.ok(compact.matches.every(m => !('description' in m) && !('sourceName' in m)));
  console.log('Compact atlas lookup passed.');
  const stats = await api('/api/chain-atlas/topic-evidence', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groups: [[...gasIds, ...gasIds]], projectId: project.id })
  });
  assert.equal(stats.counts.reduce((total, r) => total + r.events, 0), gasBundle.events.length);
  assert.equal(stats.documents.length, new Set(gasBundle.events.map(e => e.documentId)).size);
  console.log('Packaged evidence counts and document deduplication passed.');
  await evaluate(() => document.querySelector('[aria-label="查看知识 天然气"], [aria-label="View knowledge 天然气"]')?.click());
  await until(() => evaluate(() => document.querySelector('dialog.atlas-references[open] h2')?.textContent.trim() === '天然气'),
    'Natural gas material roles did not open their aggregated knowledge drawer');
  await evaluate(() => document.querySelector('dialog.atlas-references[open] [data-tab="original"]').click());
  await until(() => evaluate(() => !!document.querySelector('dialog.atlas-references[open] .mention-results[aria-busy="false"]')), 'Inline source text did not load');
  await evaluate(() => Array.from(document.querySelectorAll('dialog.atlas-references[open] button'))
    .find(button => /^(关闭|Close)$/.test((button.getAttribute('aria-label') || button.textContent).trim()))?.click());
  await until(() => evaluate(() => !document.querySelector('dialog.atlas-references[open]')), 'Natural gas drawer did not close');
  await until(() => enterAtlasSearch('74-85-1'), 'Source search was unavailable');
  await until(() => evaluate(() => {
    const row = Array.from(document.querySelectorAll('.chain-atlas-results .chain-atlas-row'))
      .find(item => item.querySelector('.chain-atlas-node-label')?.textContent === '乙烯' &&
        item.textContent.includes('CAS 74-85-1'));
    const locate = row?.querySelector('.chain-atlas-row-main');
    if (!locate) return false;
    locate.click();
    return true;
  }), 'Atlas search result did not locate the node in its branch');
  await until(() => evaluate(() => {
    const row = document.querySelector('.chain-atlas-tree .chain-atlas-row[data-focused="true"]');
    const primary = row?.querySelector('.chain-atlas-row-main');
    if (!primary || !row.querySelector('.chain-atlas-match')) return false;
    const branchCount=primary.querySelector('.chain-atlas-branch-count');
    if (!branchCount) return false;
    branchCount.click();
    return true;
  }), 'A matching entity blocked expansion from the rest of the row');
  assert.equal(await evaluate(() => !!document.querySelector('dialog.atlas-references[open]')), false,
    'Row expansion opened a drawer instead of expanding');
  await until(() => evaluate(() => {
    const match = document.querySelector('.chain-atlas-row[data-focused="true"] .chain-atlas-match');
    if (!match) return false;
    match.click();
    return true;
  }), 'No library entity matched the atlas node');
  await until(() => evaluate(entity =>
    document.querySelector('dialog.atlas-references[open] h2')?.textContent.trim() === entity,
    entity), 'Atlas entity did not open the library detail drawer');
  assert.equal(await evaluate(() =>
    document.querySelector('.chain-atlas-row[data-focused="true"] .chain-atlas-row-main')?.getAttribute('aria-expanded')), 'true',
    'Opening an entity changed the branch expansion state');

  if (mode === 'write') {
    for (const [format,ext] of [['dump','dump'],['pack','sagpack']]) {
      const file=path.join(profile,'整包测试.'+ext);
      const data={project:project.id,file,format};
      const out=await desktopTask('transfer',{...data,action:'save'});
      assert.equal(out.counts.atlas_chunk_vectors,0);
      assert.ok(out.counts.events && out.counts.entities && out.counts.source_chunks);
      console.log('Checking desktop migration',format,fs.statSync(file).size,'bytes');
      const loaded=await desktopTask('transfer',{...data,action:'load'});
      assert.notEqual(loaded.id,project.id);
      assert.ok(loaded.renamed);
      for (const k of ['documents','source_chunks','events','event_entities','entities'])
        assert.equal(loaded.counts[k],out.counts[k]);
      assert.ok((await desktopTask('transfer',{...data,action:'load'})).duplicate);
      assert.ok((await api(`/api/projects/${loaded.id}/documents`)).documents.some(d=>d.title===imported[0].title));
      // Keep duplicate fixtures out of the restart test's global top results.
      await api(`/api/projects/${loaded.id}?permanent=true`,{method:'DELETE'});
      fs.unlinkSync(file);
    }
    console.log('Desktop migration without a vector model, DUMP, pack, duplicate and conflict handling passed.');
  }
  if (mode !== 'read') fs.writeFileSync(baseline, JSON.stringify({ projectId: project.id, imported }));
  fs.writeFileSync(path.join(profile, `smoke-${mode}.ok`), origin + '\n');
}

async function holdNextDrawerFetch(evaluate, resource) {
  await evaluate(resource => {
    const fetchResponse = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      if (!new URL(input, window.location.href).pathname.startsWith('/api/' + resource + '/')) {
        return fetchResponse(input, options);
      }
      window.fetch = fetchResponse;
      window.__heldDrawerSignal = options.signal;
      const hold = new Promise(resolve => { window.__releaseDrawerFetch = resolve; });
      const [response] = await Promise.all([fetchResponse(input, options), hold]);
      return response;
    };
  }, resource);
}

async function verifyMultiBookImport(api) {
  const headers = { 'Content-Type': 'application/json' };
  const post = (url, input, status) => api(url, { method: 'POST', headers, body: JSON.stringify(input) }, status);
  const { project } = await post('/api/projects', { name: '多文档导入测试' }, 201);
  try {
    const input = { sourceId: project.id, fileName: '多文档导出.json', format: 'json', content: JSON.stringify({
      schemaVersion: 1, project: { name: 'SAG 导出' }, documents: [
        { title: '产品资料', sourceName: '第一册', sourceAuthor: '作者甲', chunks: [
          { id: '01', heading: '树脂产品', content: '一段原文对应两条事件。', events: [
            { title: '外观检测', content: '检查外观。', entities: [{ entityType: '产品', entityName: '树脂' }] },
            { title: '尺寸检测', content: '检查尺寸。' }
          ] }
        ], eventsWithoutChunk: [{ title: '资料摘要', content: '树脂产品测试摘要。' }] },
        { title: '产品资料', sourceName: '第二册', content: '第二册原文。', chunks: [], eventsWithoutChunk: [] }
      ]
    }) };
    const result = await post('/api/documents/import-structured', input, 201);
    assert.equal(result.documentCount, 2);
    assert.equal(result.chunkCount, 1);
    assert.equal(result.eventCount, 3);
    const { documents } = await api(`/api/projects/${project.id}/documents`);
    assert.equal(documents.length, 2);
    assert.ok(documents.some(item => item.sourceName === '第二册' && item.title === '产品资料'));
    const id = documents.find(item => item.sourceAuthor === '作者甲').id;
    const { chunks } = await api(`/api/documents/${id}/chunks`);
    const { events } = await api(`/api/documents/${id}/events`);
    assert.equal(chunks.length, 1);
    assert.equal(events.filter(item => item.chunkId === chunks[0].id).length, 2);
    assert.equal(events.find(item => item.title === '资料摘要').chunkId, null);
    const related = await api(`/api/events/${events.find(item => item.title === '外观检测').id}`);
    assert.equal(related.entities[0].name, '树脂');
    assert.ok(related.event.titleEmbedding == null && related.event.contentEmbedding == null);
    const entityDetail = await api(`/api/entities/${related.entities[0].id}`);
    assert.ok(entityDetail.entity.embedding == null, 'Structured import generated a local vector');

    const { job } = await post('/api/documents/import-structured/jobs', { ...input, appendToDocumentId: id }, 202);
    await until(async () => {
      const { job: current } = await api(`/api/documents/import-structured/jobs/${job.id}`);
      return current.status === 'FAILED' && /多.*文档/.test(current.error);
    }, 'Appending a multi-book export should not merge its books');
    const append = await post('/api/documents/import-structured', {
      ...input, appendToDocumentId: id,
      content: JSON.stringify({ title: '补充内容', chunks: [{
        key: '01', heading: '补充', content: '补充原文。',
        event: { title: '补充检测', entities: [{ type: '产品', name: '树脂' }] }
      }] })
    }, 201);
    assert.equal(append.documentId, id);
    const { documents: afterAppend } = await api(`/api/projects/${project.id}/documents`);
    assert.equal(afterAppend.length, 2);
    const { chunks: appendedChunks } = await api(`/api/documents/${id}/chunks`);
    assert.deepEqual(appendedChunks.map(item => item.rank), [0, 1]);
  } finally {
    await api(`/api/projects/${project.id}?permanent=true`, { method: 'DELETE' });
  }
}

async function selectGraphEntityByKeyboard(evaluate, name) {
  return evaluate(name => {
    const canvas = document.querySelector('[data-graph-canvas="orbital-3d"]');
    const labels = [...document.querySelectorAll('.sag-orbital-label')];
    for (let index = 0; index < labels.length; index++) {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const label = document.querySelector('.sag-orbital-label[data-active="true"][data-kind="entity"] span');
      if (label?.textContent === name) {
        canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return true;
      }
    }
    return false;
  }, name);
}

async function verifyLibraryMcp(api, profile, project, eventTitle, entityId) {
  const { settings } = await api('/api/settings/mcp');
  const config = settings.clientConfigs[0].config.mcpServers.sag;
  assert.equal(config.type, 'stdio');
  assert.equal(config.command, process.execPath);
  assert.equal(config.env.SAG_DESKTOP_MCP_PROFILE, profile);
  assert.equal(config.env.SAG_DESKTOP_MCP_AUTO_LAUNCH, undefined, 'A smoke profile must not auto-launch the installed app');
  assert.equal(path.basename(config.args[0]), 'desktop-server.js');
  assert.ok(path.isAbsolute(config.command) && config.args.every(arg => path.isAbsolute(arg)));
  assert.ok(!JSON.stringify(config).includes('SAG_MCP_SOURCE_ID'), 'Config still binds a project');
  const backend = path.dirname(path.dirname(path.dirname(path.dirname(config.args[0]))));
  const requireBackend = createRequire(path.join(backend, 'package.json'));
  const { Client } = requireBackend('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = requireBackend('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'atlas-desktop-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ ...config, cwd: os.tmpdir(), stderr: 'pipe' });
  transport.stderr?.on('data', buffer => process.stderr.write(buffer));
  await client.connect(transport);
  try {
    const list = await client.listTools();
    assert.deepEqual(list.tools.map(tool => tool.name).sort(), [
      'sag_book_passage', 'sag_chain_research', 'sag_get_chain', 'sag_get_chunk', 'sag_get_entity', 'sag_get_event',
      'sag_get_route', 'sag_list_projects', 'sag_search', 'sag_search_books', 'sag_stage_routes', 'sag_trace_source'
    ]);
    const call = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result.content));
      return JSON.parse(result.content[0].text);
    };
    assert.equal(list.tools.find(x=>x.name==='sag_stage_routes').annotations.readOnlyHint,false);
    assert.equal((await call('sag_get_chain',{query:'碳酸钠'})).focus,'纯碱');
    assert.ok((await call('sag_list_projects')).projects.some(item => item.id === project.id));
    const results = await call('sag_search', { query: '沥青' });
    assert.ok(results.matches.some(item => item.id === entityId && item.projectId === project.id));
    const textMatch = results.matches.find(item => item.kind === 'chunk' && item.label === '建材目录');
    assert.ok(textMatch, 'Full-text lookup failed for a word only in the original text');
    assert.ok((await call('sag_get_chunk', { chunkId: textMatch.id })).chunks[0].content.includes('沥青'));
    assert.equal((await call('sag_get_entity', { entityId })).entity.name, '沥青');
    const eventResults = await call('sag_search', { query: eventTitle, projectId: project.id, limit: 1 });
    assert.equal((await call('sag_get_event', { eventId: eventResults.matches[0].id })).event.title, eventTitle);
    const scopeProjects = [];
    const headers = { 'Content-Type': 'application/json' };
    try {
      for (const name of ['MCP scope two', 'MCP scope three']) {
        const { project: temporary } = await api('/api/projects', {
          method: 'POST', headers, body: JSON.stringify({ name })
        }, 201);
        scopeProjects.push(temporary);
        await api('/api/documents/upload', { method: 'POST', headers,
          body: JSON.stringify({ sourceId: temporary.id, fileName: name + '.md', content: '# 范围回归沥青检索\n\n沥青' })
        }, 201);
      }
      const [secondProject, excludedProject] = scopeProjects;
      const name = 'Renamed MCP scope';
      await api(`/api/projects/${secondProject.id}`, { method: 'PATCH', headers, body: JSON.stringify({ name }) });
      assert.ok((await call('sag_list_projects')).projects.some(item => item.id === secondProject.id && item.name === name));
      const oneProject = await call('sag_search', { query: '沥青', projectId: secondProject.id });
      assert.ok(oneProject.matches.length && oneProject.matches.every(item => item.projectId === secondProject.id));
      const selected = await call('sag_search', { query: '沥青', projectIds: [project.id, secondProject.id], limit: 20 });
      assert.deepEqual(new Set(selected.matches.map(match => match.projectId)), new Set([project.id, secondProject.id]));
      const defaultScope = await call('sag_search', { query: '沥青', limit: 20 });
      assert.ok(defaultScope.matches.some(item => item.projectId === excludedProject.id));
    } finally {
      for (const { id } of scopeProjects) await api(`/api/projects/${id}?permanent=true`, { method: 'DELETE' });
    }
    console.log('Packaged stdio config listed projects and read exact entities, events and source text from an unrelated working directory.');
  } finally {
    await client.close();
  }
}

async function graphStress(contents, evaluate, api) {
  await until(() => evaluate(() => document.querySelector('.chain-atlas-index')), 'Workspace did not mount');
  const { projects } = await api('/api/mcp/projects');
  const project = projects.find(item => item.name === '11月26日') ?? projects[0];
  const route = `/api/projects/${project.id}/graph`;
  await evaluate(() => {
    localStorage.removeItem('sag:hypergraph:mode');
    window.__graphFrames = 0;
    window.__graphDraws = 0;
    window.__graphFirstFrameDraws = 0;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...options) {
      if (kind !== 'webgl2') return getContext.call(this, kind, ...options);
      window.__graphContextRequestedAt ??= performance.now();
      const context = getContext.call(this, kind, ...options);
      window.__graphContextReadyAt ??= performance.now();
      return context;
    };
    for (const name of ['drawArrays', 'drawElements']) {
      const draw = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...args) {
        window.__graphDraws += 1;
        return draw.apply(this, args);
      };
    }
    const original = WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear = function (...args) {
      window.__graphFrames += 1;
      window.__graphFirstClearAt ??= performance.now();
      if (window.__graphFrames === 2) window.__graphFirstFrameDraws = window.__graphDraws;
      return original.apply(this, args);
    };
    window.__graphOpenedAt = performance.now();
    [...document.querySelectorAll('.chem-workspace-tabs button')]
      .find(button => /知识超图|Hypergraph/.test(button.textContent)).click();
  });
  const firstFrameMs = await evaluate(() => new Promise((resolve, reject) => {
    function check() {
      const elapsed = Math.round(performance.now() - window.__graphOpenedAt);
      if (document.querySelector('[data-graph-canvas-state="ready"]')) {
        resolve(elapsed);
      } else if (elapsed > 10_000) {
        reject(new Error('3D did not draw within 10 seconds'));
      } else {
        requestAnimationFrame(check);
      }
    }
    requestAnimationFrame(check);
  }));
  const firstFrameDraws = await evaluate(() => window.__graphFirstFrameDraws || window.__graphDraws);
  const coldStages = await evaluate(() => ({
    contextRequestMs: Math.round(window.__graphContextRequestedAt - window.__graphOpenedAt),
    contextSetupMs: Math.round(window.__graphContextReadyAt - window.__graphContextRequestedAt),
    clearMs: Math.round(window.__graphFirstClearAt - window.__graphOpenedAt),
    requests: performance.getEntriesByType('resource')
      .filter(entry => entry.startTime >= window.__graphOpenedAt && /\/(graph|ProjectGraph3D-)/.test(entry.name))
      .map(entry => [new URL(entry.name).pathname.split('/').at(-1), Math.round(entry.duration)])
  }));
  const firstNodeMs = await evaluate(() => new Promise((resolve, reject) => {
    const canvas = document.querySelector('[data-graph-canvas-state="ready"]');
    const { x, y, width, height } = canvas.getBoundingClientRect();
    const start = performance.now();
    const point = { clientX: x + width / 2, clientY: y + height / 2, bubbles: true };
    canvas.dispatchEvent(new PointerEvent('pointerdown', point));
    canvas.dispatchEvent(new PointerEvent('pointerup', point));
    function check() {
      const elapsed = Math.round(performance.now() - start);
      if (document.querySelector('[data-sag-detail-drawer]')) resolve(elapsed);
      else if (elapsed > 10_000) reject(new Error('The first 3D click did not open an event'));
      else requestAnimationFrame(check);
    }
    check();
  }));
  await evaluate(() => [...document.querySelectorAll('[data-sag-detail-drawer] button')]
    .find(button => /^(关闭|Close)$/.test(button.textContent.trim())).click());
  await evaluate(() => document.querySelector('[data-graph-canvas="orbital-3d"]')
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  const searchUiMs = await evaluate(() => new Promise((resolve, reject) => {
    const input = document.querySelector('input[placeholder="搜索切片、实体或事件"], input[placeholder="Search chunks, entities or events"]');
    const start = performance.now();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '沥青');
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: '沥青' }));
    function check() {
      const elapsed = Math.round(performance.now() - start);
      if ([...input.parentElement.querySelectorAll('button')].some(button => button.textContent.includes('沥青'))) resolve(elapsed);
      else if (elapsed > 10_000) reject(new Error('Search suggestions were not shown'));
      else requestAnimationFrame(check);
    }
    check();
  }));
  await evaluate(() => document.querySelector('button[aria-label="清除图谱搜索"], button[aria-label="Clear graph search"]').click());
  const elapsed = async (run) => {
    const start = performance.now();
    const value = await run();
    return [value, Math.round(performance.now() - start)];
  };
  const [suggestions, suggestionsMs] = await elapsed(() => api(route + '/suggestions?q=' + encodeURIComponent('沥青')));
  const id = suggestions.suggestions.find(item => item.kind === 'entity').id;
  const [, detailMs] = await elapsed(() => api(`/api/entities/${id}?eventLimit=48`));
  const readPage = (input) => api(route, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, page: 1, limit: graphBatchSize }) });
  const [, entityPageMs] = await elapsed(() => readPage({ entityIds: [id] }));
  const [, queryPageMs] = await elapsed(() => readPage({ query: '沥青' }));
  console.log(JSON.stringify({ firstFrameMs, firstFrameDraws, firstNodeMs, searchUiMs, suggestionsMs, detailMs, entityPageMs, queryPageMs, coldStages }));
  const idleFrames = async () => {
    await delay(300);
    const before = await evaluate(() => window.__graphFrames);
    await delay(700);
    return await evaluate(() => window.__graphFrames) - before;
  };
  const baselineFrames = await idleFrames();
  let transitionMax = 0;
  for (const title of ['生产工艺', '应用领域', '生产企业', '生产工艺']) {
    await evaluate(() => [...document.querySelectorAll('[data-sag-entity-type-panel] button')]
      .find(button => /^(清空|Clear)$/.test(button.textContent.trim())).click());
    await until(() => evaluate(() => [...document.querySelectorAll('[data-sag-entity-type-panel] input[type="checkbox"]')]
      .every(input => !input.checked)), 'Category selection did not clear');
    const start = await evaluate(title => {
      const input = [...document.querySelectorAll('[data-sag-entity-type-panel] label')]
        .find(label => [...label.querySelectorAll('[title]')].some(item => item.title === title))?.querySelector('input');
      if (!input) throw new Error('Missing test category ' + title);
      const start = performance.now();
      input.click();
      return start;
    }, title);
    const stage = await until(() => evaluate((title, size) => {
      const labels = [...document.querySelectorAll('.sag-orbital-label [data-event-category]')];
      if (labels.length !== size || !labels.every(label => label.textContent === title)) return 0;
      return performance.now();
    }, title, graphBatchSize), 'Changing the category did not render all events for ' + title);
    transitionMax = Math.max(transitionMax, Math.round(stage - start));
  }
  const zoomFrame = await evaluate(() => {
    const canvas = document.querySelector('[data-graph-canvas="orbital-3d"]');
    for (let index = 0; index < 35; index++) {
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 150, cancelable: true }));
    }
    return window.__graphFrames;
  });
  await until(() => evaluate(before => window.__graphFrames > before, zoomFrame), 'Zoom did not request a frame');
  let afterZoomIdleFrames = await idleFrames();
  if (afterZoomIdleFrames > 0) afterZoomIdleFrames = await idleFrames();
  const box = await evaluate(() => {
    const bounds = document.querySelector('[data-graph-canvas="orbital-3d"]').getBoundingClientRect();
    return { x: Math.round(bounds.x + bounds.width / 2 - 45), y: Math.round(bounds.y + bounds.height / 2 - 45), width: 90, height: 90 };
  });
  const image = await contents.capturePage(box);
  const pixels = image.toBitmap();
  let litPlanetPixels = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    const [blue, green, red] = [pixels[index], pixels[index + 1], pixels[index + 2]];
    if (Math.max(red, green, blue) > 95 && Math.max(red, green, blue) - Math.min(red, green, blue) > 32) {
      litPlanetPixels += 1;
    }
  }
  const metrics = { idleFrames700ms: baselineFrames, slowestCategoryMs: transitionMax, afterZoomIdleFrames700ms: afterZoomIdleFrames, litPlanetPixels };
  console.log(JSON.stringify(metrics));
  if (!process.env.SAG_GRAPH_METRICS_ONLY) {
    assert.equal(baselineFrames, 0, 'A stationary scene should not keep drawing');
    assert.equal(afterZoomIdleFrames, 0, 'The idle draw loop should stop again after zooming');
    assert.ok(litPlanetPixels > 100, 'The furthest zoom clipped the planet');
  }
  const lostContext = await evaluate(() => {
    const canvas = document.querySelector('[data-graph-canvas="orbital-3d"]');
    const extension = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if (extension) extension.loseContext();
    else canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    return Boolean(extension);
  });
  await until(() => evaluate(() => Boolean(document.querySelector('[data-graph-renderer="atlas-2d"]'))), 'Context loss did not fall back to a usable graph');
  console.log(lostContext ? 'Recovered from actual WebGL context loss by switching to 2D.' : 'Verified 2D fallback for a WebGL context loss event.');

}

module.exports = { smoke };
