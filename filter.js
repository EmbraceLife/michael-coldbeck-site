/* Filter：未读/简单/困难/疑惑 */
(function(){
  var pg = location.href.split('/').pop().split('#')[0] || 'index.html';
  var stKey = 'card-status-' + pg;
  function getStatus(){ try { return JSON.parse(localStorage.getItem(stKey) || '{}'); } catch(e){ return {}; } }
  function setStatus(s){ localStorage.setItem(stKey, JSON.stringify(s)); }

  function injectFilter(){
    var sections = document.querySelectorAll('section.sec');
    sections.forEach(function(sec){
      var id = sec.id;
      if(!id) return;
      if(sec.querySelector('.sec-filter')) return;
      var head = sec.querySelector('h2');
      if(!head) return;
      var sel = document.createElement('select');
      sel.className = 'sec-filter';
      sel.innerHTML = '<option value="unknown">未读</option><option value="easy">简单</option><option value="hard">困难</option><option value="confusing">疑惑</option>';
      var st = getStatus();
      sel.value = st[id] || 'unknown';
      sel.onchange = function(){
        var s = getStatus();
        s[id] = sel.value;
        setStatus(s);
        applyFilter();
      };
      head.appendChild(sel);
    });
  }

  function applyFilter(){
    var st = getStatus();
    document.querySelectorAll('section.sec').forEach(function(sec){
      var id = sec.id;
      var status = st[id] || 'unknown';
      sec.dataset.status = status;
      sec.style.opacity = status === 'unknown' ? '1' : '0.5';
    });
  }

  injectFilter();
  applyFilter();
})();
