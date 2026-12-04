// 紹介サイト: 導入のご相談フォームの送信（POST /contact）
(function () {
  const API = 'https://5rmuhg7c8d.execute-api.ap-northeast-1.amazonaws.com/prod';
  const form = document.getElementById('contact-form');
  if (!form) return;
  const msg = form.querySelector('.msg');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const val = (k) => String(fd.get(k) || '').trim();
    msg.className = 'msg'; msg.textContent = '';
    if (!val('name') || !val('email') || !val('message')) { msg.className = 'msg err'; msg.textContent = 'お名前・メールアドレス・ご相談内容をご入力ください。'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val('email'))) { msg.className = 'msg err'; msg.textContent = 'メールアドレスの形式をご確認ください。'; return; }
    if (!fd.get('agree')) { msg.className = 'msg err'; msg.textContent = 'プライバシーポリシーへの同意をお願いします。'; return; }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = '送信しています…';
    try {
      const res = await fetch(`${API}/contact`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'inquiry', topic: val('topic'), org: val('org'), name: val('name'), email: val('email'),
          phone: val('phone'), message: val('message'), website: val('website'), page: location.href,
        }),
      });
      if (res.status === 429) throw new Error('too_many');
      if (!res.ok) throw new Error(String(res.status));
      form.reset();
      msg.className = 'msg ok';
      msg.textContent = 'お問い合わせを受け付けました。担当者より、ご入力のメールアドレスへご連絡いたします。';
    } catch (err) {
      msg.className = 'msg err';
      msg.textContent = err.message === 'too_many'
        ? '短い時間に何度も送信されています。しばらくしてからお試しください。'
        : '送信できませんでした。時間をおいて、もう一度お試しください。';
    } finally {
      btn.disabled = false; btn.textContent = '送 信 す る';
    }
  });
})();
