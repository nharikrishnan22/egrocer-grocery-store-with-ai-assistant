// The shopping assistant panel on the shop page. Suggested products get Add to basket buttons,
// which use the normal basket API, so prices always come from the server.

export async function bindChat({ api, node, products, unitPrice, addOne, report }) {
  const state = await api('/chat');
  if (!state.available) return null;

  const catalogue = new Map(products.map(product => [product.id, product]));
  const toggle = document.getElementById('chat-open');
  const panel = document.getElementById('chat');
  const log = document.getElementById('chat-log');
  const form = document.getElementById('chat-form');
  const input = form.elements.message;
  const sendButton = document.getElementById('chat-send');
  const restart = document.getElementById('chat-new');
  let sending = false;

  function suggestions(ids) {
    const list = node('ul', undefined, 'chat-products');
    for (const id of ids) {
      const product = catalogue.get(id);
      if (!product) continue;
      const item = node('li');
      const add = node('button', 'Add', 'button quiet');
      add.type = 'button';
      add.setAttribute('aria-label', 'Add ' + product.name + ' to basket');
      add.addEventListener('click', async () => {
        add.disabled = true;
        try {
          await addOne(product);
          add.textContent = 'Added';
        } catch (error) {
          report(error.message, true);
        } finally {
          add.disabled = false;
        }
      });
      const text = node('span');
      text.append(node('strong', product.name), node('span', unitPrice(product), 'muted'));
      item.append(text, add);
      list.append(item);
    }
    return list;
  }

  function bubble(role, content, ids = []) {
    const message = node('div', undefined, 'chat-message ' + role);
    message.append(node('p', content));
    if (ids.length) message.append(suggestions(ids));
    log.append(message);
    log.scrollTop = log.scrollHeight;
    return message;
  }

  function showHistory(messages) {
    log.replaceChildren();
    if (!messages.length) {
      bubble('assistant', 'Hi! Ask me anything about our fruit and veg, like “what’s under £1?” or “what do I need for a roast?”');
    }
    for (const message of messages) bubble(message.role, message.content, message.products);
  }

  function open() {
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    log.scrollTop = log.scrollHeight;
    input.focus();
  }

  function close() {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.focus();
  }

  async function send(text) {
    if (sending || !text.trim()) return;
    sending = sendButton.disabled = true;
    input.value = '';
    bubble('user', text.trim());
    const pending = bubble('assistant pending', 'Thinking…');
    try {
      const { reply, products: ids } = await api('/chat', 'POST', { message: text });
      pending.remove();
      bubble('assistant', reply, ids);
    } catch (error) {
      pending.classList.replace('pending', 'error');
      pending.firstChild.textContent = error.message;
      input.value = text;
    } finally {
      sending = sendButton.disabled = false;
      input.focus();
    }
  }

  showHistory(state.messages);
  toggle.hidden = false;
  toggle.addEventListener('click', () => (panel.hidden ? open() : close()));
  document.getElementById('chat-close').addEventListener('click', close);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') close();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    send(input.value);
  });
  restart.addEventListener('click', async () => {
    if (sending) return;
    restart.disabled = true;
    try {
      showHistory((await api('/chat', 'DELETE', {})).messages);
      input.focus();
    } catch (error) {
      report(error.message, true);
    } finally {
      restart.disabled = false;
    }
  });

  // Opens the assistant with a question, e.g. a search that found nothing.
  return {
    ask(text) {
      open();
      send(text);
    }
  };
}
