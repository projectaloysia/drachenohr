const video = document.querySelector('video');
const play = document.querySelector('#play');
const elapsed = document.querySelector('#elapsed');
const position = document.querySelector('#position');
const scenes = document.querySelectorAll('[data-time]');
const error = document.querySelector('#error');

function refresh() {
  const t = video.currentTime;
  play.setAttribute('aria-label', video.paused ? '播放' : '暂停');
  play.classList.toggle('playing', !video.paused);
  elapsed.value = '00:' + String(Math.floor(t)).padStart(2, '0');
  position.value = t;
  for (const scene of scenes) {
    scene.setAttribute('aria-pressed', Number(scene.dataset.time) === (t < 12 ? 0 : 12));
  }
}

async function start() {
  error.textContent = '';
  try {
    await video.play();
  } catch (err) {
    if (err.name !== 'AbortError') error.textContent = '播放失败，请检查浏览器对 WebM 的支持。';
  }
}

function toggle() {
  if (video.paused) start();
  else video.pause();
}

video.addEventListener('click', toggle);
play.addEventListener('click', toggle);
for (const event of ['play', 'pause', 'timeupdate', 'seeking']) video.addEventListener(event, refresh);
for (const scene of scenes) {
  scene.addEventListener('click', () => {
    video.currentTime = Number(scene.dataset.time);
    start();
  });
}
position.addEventListener('input', () => {
  video.currentTime = position.valueAsNumber;
});
document.querySelector('#speed').addEventListener('change', event => {
  video.playbackRate = Number(event.target.value);
});
