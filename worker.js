/**
 * Cloudflare Worker backend for WCW submissions.
 *
 * IMPORTANT:
 * - Do NOT put your Telegram bot token in frontend code.
 * - Store it as a Worker secret: BOT_TOKEN
 * - Store moderator chat id as a secret/var: MODERATOR_CHAT_ID
 * - For subscriber notifications you need storage (KV/D1) of chat IDs collected on /start.
 *
 * This is a minimal example. Review and harden before production.
 */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders(env) });
    }

    if (url.pathname === '/submit' && request.method === 'POST') {
      return handleSubmit(request, env);
    }

    if (url.pathname === '/telegram-webhook' && request.method === 'POST') {
      return handleTelegramWebhook(request, env);
    }

    return json({ ok: false, error: 'Not found' }, 404, env);
  }
};

function corsHeaders(env) {
  const origin = env.ALLOWED_ORIGIN || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function json(data, status = 200, env = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(env) }
  });
}

async function handleSubmit(request, env) {
  try {
    const form = await request.formData();
    const type = String(form.get('type') || '');
    const contact = String(form.get('contact') || '');
    const link = String(form.get('link') || '');
    const description = String(form.get('description') || '');
    const file = form.get('file');

    const text =
      `🆕 Новая заявка на модерацию (WCW)\n\n` +
      `Тип: ${type}\n` +
      `Контакт: ${contact || '-'}\n` +
      `Ссылка: ${link || '-'}\n\n` +
      `Описание:\n${description || '-'}`;

    // Send text to moderator
    await tg(env, 'sendMessage', {
      chat_id: env.MODERATOR_CHAT_ID,
      text,
      disable_web_page_preview: false
    });

    // Forward file to moderator if present
    if (file && typeof file === 'object' && file.size > 0) {
      const fd = new FormData();
      fd.append('chat_id', env.MODERATOR_CHAT_ID);
      const isVideo = (file.type || '').startsWith('video/');
      const isImage = (file.type || '').startsWith('image/');
      const field = isVideo ? 'video' : (isImage ? 'photo' : 'document');
      const method = isVideo ? 'sendVideo' : (isImage ? 'sendPhoto' : 'sendDocument');
      fd.append(field, file, file.name || 'upload');
      fd.append('caption', 'Материал из формы WCW');
      await tgMultipart(env, method, fd);
    }

    // NOTE: notifying "all subscribers" requires stored subscriber chat IDs.
    // Implement /start handling in /telegram-webhook and save IDs in KV/D1,
    // then broadcast here only after moderator approval.
    return json({ ok: true }, 200, env);
  } catch (err) {
    return json({ ok: false, error: err.message || 'Server error' }, 500, env);
  }
}

async function handleTelegramWebhook(request, env) {
  const update = await request.json().catch(() => null);
  if (!update) return json({ ok: false }, 400, env);

  // Example: save subscribers on /start (requires KV binding SUBSCRIBERS)
  const msg = update.message;
  if (msg && msg.text && msg.text.startsWith('/start') && env.SUBSCRIBERS) {
    const id = String(msg.chat.id);
    await env.SUBSCRIBERS.put(id, '1');
    await tg(env, 'sendMessage', { chat_id: id, text: 'Вы подписаны на уведомления War Crimes Watch.' });
  }

  // TODO: add moderator approve/reject commands/buttons.
  // On approve: load subscriber IDs from KV/D1 and send notification.
  return json({ ok: true }, 200, env);
}

async function tg(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(data.description || 'Telegram API error');
  return data;
}

async function tgMultipart(env, method, formData) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    body: formData
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(data.description || 'Telegram API error');
  return data;
}
