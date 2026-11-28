/* 文章搜索：三种模式独立切换（互不干扰）
   - Keyword 本地：词 AND 匹配 标题/整篇摘要段/各子节标题与节摘要，不调 API、不花钱
   - Fuzzy 模糊：移植自原 solveblog 的 fuzzy search（字符子序列匹配 + 高亮 + 三级评分）
   - Natural Language Search：用一句日常话提问，浏览器直连 OpenRouter（Jev 模型）两轮挑出最相关文章，显示真实模型/耗时/费用
   三种模式共用同一套文章结构字段：title + summary + sections[{title,summary}]。
   key 由读者自己在页面顶部填入，只存在他自己的 localStorage；服务端不保存任何人的 key。 */
(function(){
  var input = document.getElementById('code-search-input');
  var btn = document.getElementById('code-search-btn');
  var results = document.getElementById('code-search-results');
  var modeBtn = document.getElementById('code-search-mode');
  if(!input || !btn || !results) return;

  var MODES = [
    {id:'keyword', label:'Keyword 本地', cls:'is-keyword'},
    {id:'fuzzy',   label:'Fuzzy 模糊',   cls:'is-fuzzy'},
    {id:'rank',    label:'Natural Language Search',    cls:'is-rank'}
  ];
  var mi = 0;              // 当前模式下标，默认 keyword
  var cache = null;
  var HIST_KEY = 'search-history';
  var KEY_STORE = 'openrouter-key';   // 读者自己的 key，只存本机浏览器

  var keyWrap = document.getElementById('or-key-wrap');
  var keyInput = document.getElementById('or-key-input');
  var keySave = document.getElementById('or-key-save');

  function getKey(){
    try { return (localStorage.getItem(KEY_STORE) || '').trim(); } catch(e){ return ''; }
  }
  // 只在 Rank 模式、且还没填 key 时露出输入框；填好就收起
  function refreshKeyUI(){
    if(!keyWrap) return;
    keyWrap.style.display = ((MODES[mi].id === 'rank') && !getKey()) ? 'flex' : 'none';
  }
  if(keySave){
    keySave.onclick = function(){
      var v = (keyInput.value || '').trim();
      if(!v){ keyInput.focus(); return; }
      try { localStorage.setItem(KEY_STORE, v); } catch(e){}
      keyInput.value = '';
      refreshKeyUI();
      if(input.value.trim()) doSearch();
    };
  }
  if(keyInput){
    keyInput.onkeydown = function(e){
      if(e.key === 'Enter'){ e.preventDefault(); if(keySave) keySave.click(); }
    };
  }

  function getHistory(){
    try { return JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); }
    catch(e){ return []; }
  }
  function pushHistory(q){
    var h = getHistory().filter(function(x){ return x !== q; });
    h.unshift(q);
    h = h.slice(0, 10);
    localStorage.setItem(HIST_KEY, JSON.stringify(h));
  }
  function renderHistory(){
    var h = getHistory();
    if(!h.length) return '';
    return '<div class="nsearch-history">'
      + h.map(function(q){ return '<div class="nsearch-hist-item">' + esc(q) + '</div>'; }).join('')
      + '</div>';
  }

  function esc(s){
    return String(s).replace(/[&<>"]/g, function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];
    });
  }
  function now(){ return (window.performance && performance.now) ? performance.now() : Date.now(); }

  function loadIndex(){
    if(cache) return Promise.resolve(cache);
    return fetch('search_index.json')
      .then(function(r){ return r.json(); })
      .then(function(d){ cache = d || []; return cache; });
  }

  // 命中的子节：solveblog 同款"词内"匹配（任一查询词在子节标题/节摘要的某个单词内
  // 精确子串或字符子序列命中即算），点击跳文章。与 solveblog 的 headings 过滤逻辑 1:1 对齐。
  function headingMatches(c, q){
    if(!q) return [];
    var words = q.trim().split(/\s+/).filter(Boolean);
    return (c.sections || []).filter(function(s){
      var hText = ((s.title || '') + ' ' + (s.summary || '')).toLowerCase();
      var hWords = hText.split(/\s+/);
      return words.some(function(w){
        var wl = w.toLowerCase();
        return hWords.some(function(hWord){
          if(hWord.indexOf(wl) >= 0) return true;       // 单词内精确子串
          var si = 0;                                    // 单词内字符子序列（允许漏字母）
          for(var i = 0; i < wl.length; i++){
            si = hWord.indexOf(wl[i], si) + 1;
            if(si === 0) return false;
          }
          return true;
        });
      });
    }).slice(0, 6);
  }
  function renderItems(items, q, useHighlight){
    // 索引 summary 带 "*generated summary:* " 元前缀，展示时剥掉（保留完整正文）
    function cleanSum(s){ return (s || '').replace(/^\*generated summary:\*\s*/i, ''); }
    return items.map(function(c){
      var title = c.title || '';
      var titleHtml = (useHighlight && q) ? highlight(title, q) : esc(title);
      var hits = headingMatches(c, q);
      var subs = hits.length
        ? '<ul class="nsearch-subs">' + hits.map(function(s){
            return '<li class="nsearch-sub">' + highlight(s.title || '', q) + '</li>';
          }).join('') + '</ul>'
        : '';
      var sm = cleanSum(c.summary);
      return '<div class="nsearch-item" data-link="' + esc(c.anchor) + '">'
           + '<div class="ctx">' + titleHtml + '</div>'
           + subs
           + (sm ? '<div class="snip">' + ((q && useHighlight) ? highlight(sm, q) : esc(sm)) + '</div>' : '')
           + '</div>';
    }).join('');
  }
  function bindItems(){
    results.querySelectorAll('.nsearch-item').forEach(function(el){
      el.onclick = function(){ window.location.href = el.getAttribute('data-link'); };
    });
  }

  /* 搜索材料：只搜文章结构（标题 + 整篇摘要段 + 各子节标题 + 各节摘要），不搜全文、不搜代码 */
  function fieldText(c){
    var secs = (c.sections || []).map(function(s){ return s.title + ' ' + s.summary; }).join(' ');
    return (c.title || '') + ' ' + (c.summary || '') + ' ' + secs;
  }
  function sectionsText(c){
    return (c.sections || []).map(function(s){ return s.title + ' ' + s.summary; }).join(' ');
  }

  /* ================= Keyword 本地（搜文章结构字段） ================= */
  function keywordSearch(q){
    var terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    loadIndex().then(function(data){
      var t0 = now();
      var scored = [];
      data.forEach(function(c){
        var title = (c.title || '').toLowerCase();
        var summary = (c.summary || '').toLowerCase();
        var secs = sectionsText(c).toLowerCase();
        var hay = title + ' ' + summary + ' ' + secs;
        if(!terms.every(function(t){ return hay.indexOf(t) >= 0; })) return;
        var score = 0;
        if(terms.every(function(t){ return title.indexOf(t) >= 0; })) score += 20;
        if(terms.every(function(t){ return summary.indexOf(t) >= 0; })) score += 10;
        if(terms.every(function(t){ return secs.indexOf(t) >= 0; })) score += 5;
        score += Math.min(terms.length, 3);
        scored.push({c: c, score: score});
      });
      scored.sort(function(a, b){ return b.score - a.score; });
      var items = scored.slice(0, 15).map(function(x){ return x.c; });

      if(!items.length){
        results.innerHTML = '<div class="nsearch-empty">没找到相关文章（试试 Fuzzy 模糊）</div>';
        return;
      }
      var html = '<div class="nsearch-title">找到 ' + items.length + ' 个相关文章</div>';
      html += renderItems(items, q, true);
      var ms = (now() - t0).toFixed(2);
      html += '<div class="nsearch-footer">共搜 ' + data.length + ' 篇文章 ｜ 耗时 '
           + ms + ' ms ｜ 本地关键词匹配（无模型） ｜ 费用 $0.00000</div>';
      results.innerHTML = html;
      bindItems();
    }).catch(function(){
      results.innerHTML = '<div class="nsearch-empty">搜索失败（找不到 search_index.json）</div>';
    });
  }

  /* ================= Fuzzy 模糊（移植自原 solveblog 内嵌 JS） ================= */
  // 粗筛：每个词要么是子串，要么在字段里做"字符子序列"匹配（允许漏字母）
  function matchQuery(text, q){
    var words = q.trim().split(/\s+/).filter(Boolean);
    return words.every(function(w){
      var tl = text.toLowerCase(), wl = w.toLowerCase();
      if(tl.indexOf(wl) >= 0) return true;
      var si = 0;
      for(var i = 0; i < wl.length; i++){
        var idx = tl.indexOf(wl[i], si);
        if(idx === -1) return false;
        si = idx + 1;
      }
      return true;
    });
  }

  // 高亮：精确子串 → 粉红 search-highlight-exact；单词内子序列 → 黄 search-highlight
  function highlight(title, q){
    if(!q) return title;
    var words = q.trim().split(/\s+/).filter(Boolean);
    var tl = title.toLowerCase();
    var exact = new Array(title.length).fill(false);
    var fuzzy = new Array(title.length).fill(false);
    for(var wi = 0; wi < words.length; wi++){
      var wl = words[wi].toLowerCase();
      var idx = tl.indexOf(wl);
      if(idx !== -1){
        for(var i = idx; i < idx + wl.length; i++) exact[i] = true;
      } else {
        var textWords = tl.split(/\s+/);
        for(var ti = 0; ti < textWords.length; ti++){
          var tw = textWords[ti];
          var si = 0, first = -1, last = -1;
          for(var j = 0; j < tw.length; j++){
            if(si < wl.length && tw[j] === wl[si]){
              if(first === -1) first = j;
              last = j; si++;
            }
          }
          if(si === wl.length){
            var wordStart = tl.indexOf(tw);
            for(var j2 = first; j2 <= last; j2++){
              if(tw[j2 - first] && wl.indexOf(tw[j2]) >= 0 && !exact[wordStart + j2]){
                fuzzy[wordStart + j2] = true;
              }
            }
            break;
          }
        }
      }
    }
    var result = '';
    function ech(ch){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[ch] || ch; }
    for(var ci = 0; ci < title.length; ci++){
      if(exact[ci]) result += '<span class="search-highlight-exact">' + ech(title[ci]) + '</span>';
      else if(fuzzy[ci]) result += '<span class="search-highlight">' + ech(title[ci]) + '</span>';
      else result += ech(title[ci]);
    }
    return result;
  }

  // 评分（移植原 scorePost 并修复模糊词计分）：
  //   Tier1 短语连续子串 → Tier2 逐词精确 → Tier3 fuzzy 子序列。
  //   修复点：原版在 Tier2 只要有 1 个词精确命中就直接 return 50+exactScore，
  //   其余未命中的 fuzzy 词完全不参与计分 → 大量文章同分并列、排序失真。
  //   现在未精确命中的词继续做 fuzzy 子序列计分（title +6 / summary +3 / sections +2），
  //   让"命中词更多/命中位置更关键"的文章真正排前。
  function scorePost(c, q){
    var ql = q.toLowerCase();
    var words = q.trim().split(/\s+/).filter(Boolean);
    var title = c.title || '', summary = c.summary || '';
    var sections = (c.sections || []).map(function(s){ return s.title + ' ' + s.summary; });

    // Tier 1: 整句短语作为连续子串
    if(title.toLowerCase().indexOf(ql) >= 0) return 1000;
    if(summary.toLowerCase().indexOf(ql) >= 0) return 950;
    if(sections.some(function(t){ return t.toLowerCase().indexOf(ql) >= 0; })) return 900;

    // 单词内字符子序列（solveblog fuzzy 口径）
    function seqIn(text, wl){
      var si = 0;
      for(var k = 0; k < text.length && si < wl.length; k++){
        if(text[k] === wl[si]) si++;
      }
      return si === wl.length;
    }
    function fuzzyIn(txt, wl){
      var tws = txt.toLowerCase().split(/\s+/);
      for(var tj = 0; tj < tws.length; tj++){
        if(tws[tj] && seqIn(tws[tj], wl)) return true;
      }
      return false;
    }

    // Tier 2+3 融合：每词先看精确，未命中的词继续看模糊子序列（同样按字段加权）
    var exactCount = 0, exactScore = 0, fuzzyScore = 0;
    for(var i = 0; i < words.length; i++){
      var wl = words[i].toLowerCase();
      if(title.toLowerCase().indexOf(wl) >= 0){ exactCount++; exactScore += 10; }
      else if(summary.toLowerCase().indexOf(wl) >= 0){ exactCount++; exactScore += 5; }
      else if(sections.some(function(t){ return t.toLowerCase().indexOf(wl) >= 0; })){ exactCount++; exactScore += 3; }
      else if(fuzzyIn(title, wl)){ fuzzyScore += 6; }
      else if(fuzzyIn(summary, wl)){ fuzzyScore += 3; }
      else if(sections.some(function(t){ return fuzzyIn(t, wl); })){ fuzzyScore += 2; }
    }
    if(words.length >= 2 && exactCount === words.length) return 100 + exactScore;
    if(exactCount > 0) return 50 + exactScore + fuzzyScore;
    return fuzzyScore > 0 ? 10 + fuzzyScore : 0;
  }

  function fuzzySearch(q){
    loadIndex().then(function(data){
      var t0 = now();
      var scored = [];
      data.forEach(function(c){
        // solveblog 口径：逐字段 OR 匹配（title / summary / 每个子节各自整体 matchQuery），
        // 之后再用三级评分过滤（score > 0）。与 solveblog doSearch 的 matched + visible 完全一致。
        var score = scorePost(c, q);
        var fieldMatch = matchQuery(c.title || '', q)
          || (c.summary && matchQuery(c.summary, q))
          || (c.sections || []).some(function(s){
               return matchQuery((s.title || '') + ' ' + (s.summary || ''), q);
             });
        if(score > 0 && fieldMatch) scored.push({c: c, score: score});
      });
      scored.sort(function(a, b){ return b.score - a.score; });
      var items = scored.slice(0, 15).map(function(x){ return x.c; });

      if(!items.length){
        results.innerHTML = '<div class="nsearch-empty">模糊搜索没找到（试试 Keyword 或 Rank）</div>';
        return;
      }
      var html = '<div class="nsearch-title">找到 ' + items.length + ' 个相关文章（模糊）</div>';
      html += renderItems(items, q, true);
      var ms = (now() - t0).toFixed(2);
      html += '<div class="nsearch-footer">共搜 ' + data.length + ' 篇文章 ｜ 耗时 '
           + ms + ' ms ｜ 本地模糊匹配（无模型） ｜ 费用 $0.00000</div>';
      results.innerHTML = html;
      bindItems();
    }).catch(function(){
      results.innerHTML = '<div class="nsearch-empty">搜索失败</div>';
    });
  }

  /* ================= Natural Language Search：浏览器直连 OpenRouter（Jev，两轮挑选） ================= */
  var RAG_MODEL = 'typesafe/jev-1.14';
  var DECISIONS_URL = 'https://openrouter.ai/api/alpha/decisions';
  var KEY_URL = 'https://openrouter.ai/api/v1/key';
  var BATCH_CHAR_LIMIT = 40000;
  var MAX_ITEMS_PER_BATCH = 250;
  var STAGE1_TOP_K = 8;
  var STAGE2_TOP_K = 5;

  function articleLightSize(it){
    return (it.title || '').length + Math.min((it.summary || '').length, 300);
  }
  function articleFullSize(it){
    var sec = (it.sections || []).slice(0, 6).reduce(function(s, x){
      return s + Math.min((x.title || '').length, 80) + Math.min((x.summary || '').length, 300);
    }, 0);
    return (it.title || '').length + Math.min((it.summary || '').length, 1500) + sec;
  }
  function splitBatches(items, charLimit, sizeKey){
    var batches = [], cur = [], n = 0;
    items.forEach(function(it){
      var size = typeof sizeKey === 'function' ? sizeKey(it) : (it[sizeKey] || '').length;
      if(cur.length && (n + size > charLimit || cur.length >= MAX_ITEMS_PER_BATCH)){
        batches.push(cur); cur = []; n = 0;
      }
      cur.push(it); n += size;
    });
    if(cur.length) batches.push(cur);
    return batches;
  }
  function criteriaForArticle(batch, summaryLimit, sectionsLimit){
    var criteria = {}, idmap = {};
    batch.forEach(function(it, i){
      var cid = 'a' + ('0000' + i).slice(-4);
      var secs = (it.sections || []).slice(0, sectionsLimit).map(function(s){
        return ((s.title || '') + ': ' + (s.summary || '')).slice(0, 500);
      }).join(' | ');
      var text = ((it.title || '') + ' — ' + (it.summary || '').slice(0, summaryLimit)
        + (secs ? ' — ' + secs : '')).slice(0, 2500);
      criteria[cid] = text; idmap[cid] = it;
    });
    return {criteria: criteria, idmap: idmap};
  }
  function addUsage(total, u){
    total.prompt_tokens += Number(u.prompt_tokens) || 0;
    total.completion_tokens += Number(u.completion_tokens) || 0;
    total.cost += Number(u.cost) || 0;
  }
  function jevPick(criteria, question, topK, apiKey){
    var clean = {};
    Object.keys(criteria).forEach(function(k){
      var kk = String(k).trim().replace(/\n/g, ' ').slice(0, 80);
      var vv = String(criteria[k]).trim().replace(/\n/g, ' ');
      if(kk && vv) clean[kk] = vv;
    });
    if(!Object.keys(clean).length){
      return Promise.resolve({ranked: [], usage: {prompt_tokens: 0, completion_tokens: 0, cost: 0}});
    }
    var payload = {
      model: RAG_MODEL,
      state: {user_instruction: String(question)},
      questions: {pick: {
        type: 'choice',
        instructions: 'Which option best matches the user request?',
        criteria: clean
      }}
    };
    return fetch(DECISIONS_URL, {
      method: 'POST',
      headers: {'Authorization': 'Bearer ' + apiKey, 'Content-Type': 'application/json'},
      body: JSON.stringify(payload)
    }).then(function(r){
      if(!r.ok) throw {status: r.status};
      return r.json();
    }).then(function(data){
      var probs = (((data.answers || {}).pick || {}).probabilities) || {};
      var ranked = Object.keys(probs).map(function(k){ return [k, probs[k]]; })
        .sort(function(a, b){ return b[1] - a[1]; }).slice(0, topK);
      var usage = data.usage || {};
      var cost = usage.cost || usage.total_cost || 0;
      return {ranked: ranked, usage: {
        prompt_tokens: usage.input_tokens != null ? usage.input_tokens : (usage.prompt_tokens || 0),
        completion_tokens: usage.output_tokens != null ? usage.output_tokens : (usage.completion_tokens || 0),
        cost: parseFloat(cost) || 0
      }};
    });
  }
  function keyAlive(apiKey){
    return fetch(KEY_URL, {headers: {'Authorization': 'Bearer ' + apiKey}})
      .then(function(r){ return r.status === 200; })
      .catch(function(){ return true; });
  }
  function renderRank(d){
    var u = d.usage || {};
    var cost = Number(u.cost || 0).toFixed(5);
    var html = '<div class="nsearch-title">找到 ' + d.results.length + ' 个相关文章（语义）</div>';
    html += d.results.map(function(it){
      var ctx = esc(it.title || '');
      if(it.prob !== undefined) ctx += '  ·  ' + (it.prob * 100).toFixed(0) + '%';
      var sm = (it.summary || '').replace(/^\*generated summary:\*\s*/i, '');
      return '<div class="nsearch-item" data-link="' + esc(it.anchor) + '">'
           + '<div class="ctx">' + ctx + '</div>'
           + (sm ? '<div class="snip">' + esc(sm) + '</div>' : '')
           + '</div>';
    }).join('');
    html += '<div class="nsearch-footer">共搜 ' + d.total + ' 篇文章 ｜ API '
         + d.api_calls + ' 次 ｜ 耗时 ' + d.elapsed_ms + ' ms ｜ 模型 '
         + esc(d.model) + ' ｜ 费用 $' + cost + '</div>';
    results.innerHTML = html;
    bindItems();
  }

  function rankSearch(q){
    var key = getKey();
    if(!key){
      refreshKeyUI();
      results.innerHTML = '<div class="nsearch-empty">Natural Language Search 要用你自己的 OpenRouter API Key：请在上方输入框填入后点「保存」。</div>';
      results.classList.add('show');
      return;
    }
    loadIndex().then(function(data){
      var t0 = now();
      var total = {prompt_tokens: 0, completion_tokens: 0, cost: 0};
      var apiCalls = 0;
      return keyAlive(key).then(function(alive){
        if(!alive){
          try { localStorage.removeItem(KEY_STORE); } catch(e){}
          refreshKeyUI();
          results.innerHTML = '<div class="nsearch-empty">这个 API Key 无效或已被撤销（OpenRouter 拒绝了它），请换一个再试</div>';
          return null;
        }
        // 阶段 1：初筛（轻材料：title+摘要前 300）
        var survivors = [];
        var chain = Promise.resolve();
        splitBatches(data, BATCH_CHAR_LIMIT, articleLightSize).forEach(function(batch){
          chain = chain.then(function(){
            var c = criteriaForArticle(batch, 300, 0);
            return jevPick(c.criteria, q, STAGE1_TOP_K, key).then(function(res){
              apiCalls++;
              addUsage(total, res.usage);
              res.ranked.forEach(function(pair){
                var it = c.idmap[pair[0]];
                if(it) survivors.push([pair[1], it]);
              });
            });
          });
        });
        return chain.then(function(){
          if(!survivors.length){
            return {results: [], total: data.length, api_calls: apiCalls,
              message: '在 ' + data.length + ' 篇文章里没找到相关内容',
              model: RAG_MODEL, usage: total, elapsed_ms: Math.round((now() - t0) * 100) / 100};
          }
          survivors.sort(function(a, b){ return b[0] - a[0]; });
          var rankedIn = survivors.map(function(x){ return x[1]; });
          // 阶段 2：精排（完整材料：title+摘要前 1500+前 6 节）
          var finalBatches = splitBatches(rankedIn, BATCH_CHAR_LIMIT, articleFullSize);
          var finalCandidates = [];
          var chain2 = Promise.resolve();
          finalBatches.forEach(function(batch){
            chain2 = chain2.then(function(){
              var c = criteriaForArticle(batch, 1500, 6);
              var topK = finalBatches.length === 1 ? STAGE2_TOP_K : STAGE1_TOP_K;
              return jevPick(c.criteria, q, topK, key).then(function(res){
                apiCalls++;
                addUsage(total, res.usage);
                res.ranked.forEach(function(pair){
                  var it = c.idmap[pair[0]];
                  if(it) finalCandidates.push([pair[1], it]);
                });
              });
            });
          });
          return chain2.then(function(){
            finalCandidates.sort(function(a, b){ return b[0] - a[0]; });
            var results = finalCandidates.slice(0, STAGE2_TOP_K).map(function(pair){
              var it = pair[1];
              return {anchor: it.anchor, title: it.title, summary: it.summary,
                prob: Math.round(parseFloat(pair[0]) * 100) / 100};
            });
            return {results: results, total: data.length, api_calls: apiCalls,
              message: '共 ' + data.length + ' 篇文章，初筛 ' + survivors.length + ' 个，最终选 ' + results.length + ' 个',
              model: RAG_MODEL, usage: total, elapsed_ms: Math.round((now() - t0) * 100) / 100};
          });
        });
      });
    }).then(function(d){
      if(!d) return;   // key 校验失败已渲染
      if(!d.results || !d.results.length){
        results.innerHTML = '<div class="nsearch-empty">语义搜索没找到相关文章</div>';
        return;
      }
      renderRank(d);
    }).catch(function(err){
      if(err && err.status === 401){
        try { localStorage.removeItem(KEY_STORE); } catch(e){}
        refreshKeyUI();
        results.innerHTML = '<div class="nsearch-empty">这个 API Key 无效或已被撤销（OpenRouter 拒绝了它），请换一个再试</div>';
        return;
      }
      results.innerHTML = '<div class="nsearch-empty">搜索失败（网络或 API 问题，可切到 Keyword/Fuzzy）</div>';
    });
  }

  function doSearch(){
    var q = input.value.trim();
    if(!q){
      var h = getHistory();
      if(h.length){
        results.innerHTML = '<div class="nsearch-title">历史搜索</div>' + renderHistory();
        results.classList.add('show');
        results.querySelectorAll('.nsearch-hist-item').forEach(function(el){
          el.onclick = function(){ input.value = el.textContent; doSearch(); };
        });
      } else {
        results.classList.remove('show');
      }
      return;
    }
    pushHistory(q);
    results.innerHTML = '<div class="nsearch-title">搜索中…</div>';
    results.classList.add('show');
    var mode = MODES[mi].id;
    if(mode === 'rank') rankSearch(q);
    else if(mode === 'fuzzy') fuzzySearch(q);
    else keywordSearch(q);
  }

  // 模式三切：Keyword 本地 → Fuzzy 模糊 → Natural Language Search（循环）
  if(modeBtn){
    modeBtn.textContent = MODES[mi].label;
    modeBtn.classList.add(MODES[mi].cls);
    modeBtn.title = '点一下切换搜索方式：Keyword → Fuzzy → Natural Language Search';
    modeBtn.onclick = function(){
      mi = (mi + 1) % MODES.length;
      MODES.forEach(function(m){
        modeBtn.classList.toggle(m.cls, m.id === MODES[mi].id);
      });
      modeBtn.textContent = MODES[mi].label;
      modeBtn.title = MODES[mi].id === 'rank'
        ? '用一句日常话提问，Jev 模型挑出最相关文章（需填你自己的 OpenRouter key）'
        : '点一下切换搜索方式：Keyword → Fuzzy → Natural Language Search';
      refreshKeyUI();
      results.classList.remove('show');
      if(input.value.trim()) doSearch();  // 已有输入时立即用新模式重搜
    };
  }
  refreshKeyUI();
  btn.onclick = doSearch;
  input.onkeydown = function(e){ if(e.key === 'Enter') doSearch(); };
  // 逐键搜索：keyword/fuzzy 每输入一键立即搜（180ms 防抖）；rank 模式点按钮或 Enter 才搜
  var debTimer = null;
  input.addEventListener('input', function(){
    if(MODES[mi].id === 'rank') return;   // rank 走 API，不逐键
    clearTimeout(debTimer);
    debTimer = setTimeout(function(){ doSearch(); }, 180);
  });
  input.onfocus = function(){
    if(!input.value.trim()) doSearch();
  };
  document.addEventListener('click', function(e){
    if(!results.contains(e.target) && !input.contains(e.target) && !btn.contains(e.target)
       && (!modeBtn || !modeBtn.contains(e.target))){
      results.classList.remove('show');
    }
  });
})();
