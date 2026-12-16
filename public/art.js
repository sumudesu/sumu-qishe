'use strict';
const $ = id => document.getElementById(id);
const icons = {
  bot:'M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z M12 7V3h-2M1 12v3m22-3v3M8 12v2m8-2v2m-6 3h4',
  level:'M3 19v-3h3v3zm7 0v-9h3v9zm7 0V4h3v15z',
  sound:'M11 4 5 9H2v6h3l6 5z M15 8a6 6 0 0 1 0 8 M18 5a10 10 0 0 1 0 14',
  mute:'M11 4 5 9H2v6h3l6 5zM16 9l6 6m0-6-6 6',
  book:'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  x:'M6 6l12 12M6 18 18 6',
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  collapse:'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5',
  shuffle:'M3 6h2q3 0 7 6t7 6h2M3 18h2q2.5 0 5-3m4-6q2.5-3 5-3h2m-3-3 3 3-3 3m0 6 3 3-3 3',
  dice:'M14 2 3 8q-2 1-1 3l6 10q1 2 3 1l10-6q2-1 1-3L16 3q-.7-1.6-2-1zM8 11h.2M12 12h.2M16 13h.2',
  plus:'M12 4v16M4 12h16',enter:'M10 4h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-9M3 12h12m-5-5 5 5-5 5',
  users:'M14 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1m10-13a4 4 0 1 1-8 0 4 4 0 0 1 8 0m4-3q6 3 0 7m1 3q5 1 5 6',
  back:'M4 5v6h6M4 11q2-6 8-6a8 8 0 1 1-7 12',
  quit:'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m-2-8h13m-5-5 5 5-5 5',
  flag:'M5 22V4c6-5 7 4 15-1v11c-8 5-9-4-15 1',
  draw:'M5 9h14M5 15h14M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  copy:'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 4q0-1-2-1H5q-2 0-2 2v8q0 2 1 2',
  share:'M12 15V2m-4 4 4-4 4 4M7 10H4v11h16V10h-3',
  time:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2',
  check:'M4 12l5 5L20 6',
  list:'M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2',
  flip:'M3 8h18l-5-5m5 13H3l5 5'
};
function icon(k){return '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>';}
document.querySelectorAll('[data-icon]').forEach(i=>i.outerHTML=icon(i.dataset.icon));
const lotus = '<svg aria-hidden="true" viewBox="-20 -20 40 40"><g fill="none" stroke="currentColor" stroke-width="1">'+Array.from({length:8},(_,n)=>'<path transform="rotate('+45*n+')" d="M0-15Q-7-10 0-3Q7-10 0-15ZM-4-13l-2-2-1 3"/>').join('')+'<circle r="2"/></g></svg>';
function stone(p){return '<span class="stone '+p.c+(p.down?' covered':'')+'"><span>'+(p.down?lotus:XQ.name(p))+'</span></span>'}
$('open-stone').innerHTML=stone({c:'r',t:'K'});
$('closed-stone').innerHTML=stone({c:'b',down:true});

function drawGrid(){
  let lines='M0 0h800v900H0ZM0 100h800M0 200h800M0 300h800M0 400h800M0 500h800M0 600h800M0 700h800M0 800h800';
  for(let x=100;x<800;x+=100) lines+='M'+x+' 0v400m0 100v400';
  lines+='M300 0l200 200m-200 0L500 0M300 700l200 200m-200 0 200-200';
  let marks='';
  for(const [x,y] of [[1,2],[7,2],[1,7],[7,7],...[0,2,4,6,8].flatMap(x=>[[x,3],[x,6]])]){
    for(const i of [-1,1])for(const j of [-1,1]){
      if(x+i<0||x+i>8)continue;
      marks+='M'+(100*x+7*i)+' '+(100*y+21*j)+'v'+(-14*j)+'h'+(14*i);
    }
  }
  const waves='<path d="M-78 3h47c7 0 7-8 1-8s-7 12 3 12h53c9 0 10-12 3-12s-7 8 0 8h49M-44 13H44M-21-3h12c13 0 10-15 1-15s-8 9-3 9m-8 10H6c5 0 11-2 11-9s-6-8-10-6"/>';
  $('grid').innerHTML='<svg viewBox="-65 -65 930 1030" xmlns="http://www.w3.org/2000/svg"><g stroke="#6b391c" stroke-width="2.15" fill="none"><path d="'+lines+'"/><path d="'+marks+'" stroke-width="2.65"/><path d="M-9-9h818v918H-9z" stroke-width="4"/><g transform="translate(400,450)" opacity=".67">'+waves+'</g></g><g fill="#72401f" font-family="Brush,KaiTi,serif" text-anchor="middle" font-size="61"><text x="202" y="470">楚　河</text><text x="598" y="470">汉　界</text></g></svg>';
}
drawGrid();
