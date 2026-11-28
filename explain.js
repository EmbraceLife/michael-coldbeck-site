/* 逐步执行 explain — 照搬 notation_site BPL_Study_Sessions.html 的实现 */

function simpleTokenize(code){
  var toks = [], i = 0;
  while(i < code.length){
    var ch = code[i];
    if(/\s/.test(ch)){ i++; continue; }
    if(/[0-9.]/.test(ch)){
      var j = i;
      while(j < code.length && /[0-9.]/.test(code[j])) j++;
      toks.push({start:i, end:j, text:code.slice(i,j)});
      i = j; continue;
    }
    toks.push({start:i, end:i+1, text:ch});
    i++;
  }
  return toks;
}

function flatStatement(tree){
  if(!tree) return null;
  if(tree.kind === 'Statement') return tree.children;
  for(var i = 0; i < (tree.children||[]).length; i++){
    var r = flatStatement(tree.children[i]);
    if(r) return r;
  }
  return null;
}

function getContextCode(div){
  var zone = div.closest('.run-zone');
  if(!zone) return '';
  var ed = zone.querySelector('.run-editor');
  if(ed && ed.value.trim()) return ed.value.trim().replace(/^\s*%%bpl\s*[\r\n]+/, '');
  return '';
}

function injectExplain(rp){
  if(rp.querySelector('.run-explain')) return;
  var div = document.createElement('div');
  div.className = 'run-explain';
  div.innerHTML = '<div class="run-explain-head"><span class="label">逐步执行</span><label class="explain-switch"><input type="checkbox" class="explain-mode"><span class="slider"></span></label><span class="explain-mode-label">parse</span><button class="explain-btn" type="button">▶ 逐步运行</button><span class="explain-status"></span></div><textarea class="explain-editor" spellcheck="false" placeholder="粘贴要逐步执行的 BPL 代码…"></textarea><div class="explain-out"></div>';
  rp.appendChild(div);
  var sw = div.querySelector('.explain-mode');
  sw.onchange = function(){ div.querySelector('.explain-mode-label').textContent = sw.checked ? 'token' : 'parse'; };
  div.querySelector('.explain-btn').onclick = function(){ runExplain(div); };
}

function runExplain(div){
  var editor = div.querySelector('.explain-editor');
  var out = div.querySelector('.explain-out');
  var status = div.querySelector('.explain-status');
  var mode = div.querySelector('.explain-mode').checked ? 'token' : 'parse';
  var code = editor.value.trim();
  out.innerHTML = '';
  if(!code){ status.textContent = '请先粘贴代码'; return; }
  var ctxCode = getContextCode(div);
  if(mode === 'token'){ runSteps(div, code, simpleTokenize(code), /[\u4e00-\u9fff]/.test(code), ctxCode); return; }
  var isHanzi = /[\u4e00-\u9fff]/.test(code);
  fetch('/parse?code=' + encodeURIComponent(code)).then(function(r){ return r.json(); }).then(function(tree){
    var nodes = flatStatement(tree);
    if(!nodes || !nodes.length || nodes.every(function(n){ return n.kind === 'Error' || n.error; })) nodes = simpleTokenize(code);
    runSteps(div, code, nodes, isHanzi, ctxCode);
  }).catch(function(){ runSteps(div, code, simpleTokenize(code), isHanzi, ctxCode); });
}

function runSteps(div, code, nodes, isHanzi, ctxCode){
  var out = div.querySelector('.explain-out');
  div.querySelector('.explain-status').textContent = '逐步求值…';
  getBPL().then(function(m){
    // 复用同一个 session，继承前面定义的变量
    var zone = div.closest('.run-zone');
    var chKey = zone ? zone.getAttribute('data-ch') : 'default';
    window.__bplSessions = window.__bplSessions || {};
    if(!window.__bplSessions[chKey]) window.__bplSessions[chKey] = new m.Session();
    var sess = window.__bplSessions[chKey];
    var step = 0;
    function runSlice(slice){
      return new Promise(function(resolve){
        var full = '';
        if(ctxCode) full = ctxCode + '\n';
        full += slice;
        if(isHanzi && !/hanzi_aliases/.test(full)) full = '•prefs ["hanzi_aliases":$t] ⋄ ' + full;
        var outs = [], done = false;
        var tid = setTimeout(function(){ if(!done){done=true; resolve(null);} }, 1500);
        try{
          sess.run(full, function(o){
            var txt = o && o.data && o.data['text/plain'];
            if(txt !== undefined && txt !== null) outs.push(String(txt));
          });
          if(!done){ done = true; clearTimeout(tid); resolve(outs.length ? String(outs[outs.length-1]).split('\n').pop() : ''); }
        }catch(e){ if(!done){ done = true; clearTimeout(tid); resolve(null); } }
      });
    }
    function next(i){
      if(i < 0){ div.querySelector('.explain-status').textContent = '完成。'; out.classList.add('show'); return; }
      var start = nodes[i].start;
      var end = nodes[nodes.length - 1].end;
      var slice = code.slice(start, end);
      step++;
      var row = document.createElement('div');
      row.className = 'explain-step';
      row.innerHTML = '<span class="n">#'+step+'</span><span class="src" contenteditable="true" spellcheck="false"></span><span class="res"></span>';
      row.querySelector('.src').textContent = slice;
      out.appendChild(row);
      runSlice(slice).then(function(res){
        if(res === null){ row.classList.add('skip'); row.querySelector('.res').textContent = '→ （跳过）'; }
        else { row.querySelector('.res').textContent = '→ ' + (res || '∅'); }
        setTimeout(function(){ next(i-1); }, 50);
      });
      row.querySelector('.src').onblur = function(){
        var newCode = row.querySelector('.src').textContent.trim();
        row.querySelector('.res').textContent = '→ 运行中…';
        runSlice(newCode).then(function(r){
          row.classList.remove('skip');
          row.querySelector('.res').textContent = (r === null) ? '→ （跳过）' : '→ ' + (r || '∅');
        });
      };
    }
    out.classList.add('show');
    next(nodes.length - 1);
  }).catch(function(e){ div.querySelector('.explain-status').textContent = 'BPL 加载失败'; });
}

document.addEventListener('DOMContentLoaded', function(){
  document.querySelectorAll('.run-zone').forEach(function(rp){ injectExplain(rp); });
});
