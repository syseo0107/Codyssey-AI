const say = document.getElementById('say');

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 앱 안 브라우저처럼 클립보드 API가 막힌 곳에서 쓰는 방법
    const box = document.createElement('textarea');
    box.value = text;
    box.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.append(box);
    box.select();
    const done = document.execCommand('copy');
    box.remove();
    return done;
  }
}

document.addEventListener('click', async (event) => {
  const button = event.target.closest('.copy button');
  if (!button) return;
  const pre = button.previousElementSibling;
  const done = await copy(pre.textContent);
  if (!done) getSelection().selectAllChildren(pre);
  button.textContent = done ? '복사했어요' : '직접 복사';
  button.classList.toggle('ok', done);
  say.textContent = done ? '복사했어요' : '글을 골라 두었습니다. 직접 복사해 주세요.';
  clearTimeout(button.timer);
  button.timer = setTimeout(() => {
    button.textContent = '복사';
    button.classList.remove('ok');
    say.textContent = '';
  }, 2000);
});

// 휴대폰에서는 차례를 접어 둡니다.
const toc = document.querySelector('nav details');
if (toc && matchMedia('(max-width: 800px)').matches) toc.open = false;
