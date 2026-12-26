// runs in the html, ahead of every script. enter would reload the page and empty the field,
// and nothing typed is held on to for longer than a slow start takes
export const EARLY_INPUT =
  'addEventListener("submit",function(e){e.preventDefault()});' +
  "earlyText=new WeakMap;setTimeout(function(){earlyText=null},3e4);" +
  'addEventListener("input",function(e){earlyText&&earlyText.set(e.target,e.target.value)})'
