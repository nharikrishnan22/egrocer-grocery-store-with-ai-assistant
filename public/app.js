import { bindChat } from '/chat.js';
import { validateAddress } from '/model.js';

const page = document.body.dataset.page;
const byId = id => document.getElementById(id);
const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const money = pence => currency.format(pence / 100);
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Europe/London' });

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function report(text, error = false) {
  const status = byId('status');
  status.textContent = text;
  status.dataset.error = String(error);
}

async function api(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch('/api' + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new Error('Could not reach eGrocer. Check your connection and try again.');
  }
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && page !== 'login') location.replace('/login.html');
    throw Object.assign(new Error(data.error), { field: data.field });
  }
  return data;
}

function bindAuth() {
  const form = byId('auth-form');
  const toggle = byId('auth-toggle');
  const submit = byId('auth-submit');
  const password = form.elements.password;
  let register = false;
  toggle.addEventListener('click', () => {
    register = !register;
    const heading = register ? 'Create an account' : 'Sign in';
    document.title = heading + ' | eGrocer';
    byId('auth-heading').textContent = heading;
    byId('auth-description').textContent = register
      ? 'Choose a password to start shopping.'
      : 'Enter the email and password for your account.';
    byId('password-hint').hidden = !register;
    password.minLength = register ? 12 : 1;
    password.autocomplete = register ? 'new-password' : 'current-password';
    password.value = '';
    submit.textContent = heading;
    toggle.textContent = register ? 'Back to sign in' : 'Create an account';
    report('');
    form.elements.email.focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = toggle.disabled = true;
    report(register ? 'Creating your account…' : 'Signing in…');
    try {
      await api(register ? '/register' : '/login', 'POST', Object.fromEntries(new FormData(form)));
      location.replace('/shop.html');
    } catch (error) {
      report(error.message, true);
      submit.disabled = toggle.disabled = false;
    }
  });
}

function updateCount(basket) {
  const count = byId('basket-count');
  count.textContent = basket.count;
  count.setAttribute('aria-label', basket.count + ' items in basket');
}

let changingBasket = false;

function quantityForm(product, quantity, onSaved, forShop = false) {
  const form = node('form', undefined, 'quantity-form');
  const label = node('label', 'Quantity');
  const input = node('input');
  input.type = 'number';
  input.min = forShop && quantity ? '0' : '1';
  input.max = '99';
  input.step = '1';
  input.required = true;
  input.value = quantity || 1;
  input.setAttribute('aria-label', 'Quantity for ' + product.name);
  label.append(input);
  const button = node('button', forShop && !quantity ? 'Add to basket' : 'Update', 'button primary');
  button.type = 'submit';
  form.append(label, button);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (changingBasket) {
      report('Please wait for the current basket update.');
      return;
    }
    changingBasket = button.disabled = true;
    const next = input.valueAsNumber;
    try {
      const basket = await api('/basket/' + product.id, 'PUT', { quantity: next });
      onSaved(basket);
      report(next ? product.name + ' quantity saved.' : product.name + ' removed.');
      if (forShop) {
        input.min = next ? '0' : '1';
        if (!next && input.valueAsNumber === 0) input.value = '1';
        button.textContent = next ? 'Update' : 'Add to basket';
      } else {
        focusBasket(document.getElementById('quantity-' + product.id));
      }
    } catch (error) {
      report(error.message, true);
    } finally {
      changingBasket = button.disabled = false;
    }
  });
  input.id = 'quantity-' + product.id;
  return form;
}

const unitPrice = product => money(product.pricePence) + ' / ' + (product.units === '1' ? 'each' : product.units);

function focusBasket(preferred) {
  const target = preferred ?? byId('clear');
  if (target.disabled) document.querySelector('main .back').focus();
  else target.focus();
}

function productImage(product) {
  const image = node('img');
  image.src = '/img/' + product.image;
  image.alt = '';
  return image;
}

function bindSearch(cards, chat) {
  const search = byId('product-search');
  const empty = byId('no-results');
  let timer;
  let latest = '';

  // Show the cards whose ids are listed (in that visual order), or every card when ids is null.
  function show(ids, query) {
    const rank = ids && new Map(ids.map((id, i) => [id, i]));
    for (const { card, id } of cards) {
      card.hidden = rank ? !rank.has(id) : false;
      card.style.order = rank?.has(id) ? rank.get(id) : '';
    }
    const shown = rank ? rank.size : cards.length;
    empty.hidden = shown > 0;
    empty.replaceChildren();
    if (!shown) {
      empty.append(node('span', 'No produce matches “' + query + '”.'));
      if (chat) {
        const ask = node('button', 'Ask the assistant', 'button quiet');
        ask.type = 'button';
        ask.addEventListener('click', () => chat.ask(query));
        empty.append(' ', ask);
      }
    }
    return shown;
  }

  search.addEventListener('input', () => {
    const query = search.value.trim();
    latest = query;
    clearTimeout(timer);
    if (!query) {
      show(null);
      report('');
      return;
    }
    const lower = query.toLowerCase();
    show(cards.filter(card => card.text.includes(lower)).map(card => card.id), query);
    timer = setTimeout(async () => {
      let shown;
      try {
        const { results } = await api('/search?q=' + encodeURIComponent(query));
        if (query !== latest) return;
        shown = show(results.map(result => result.id), query);
      } catch {
        if (query !== latest) return;
        shown = cards.filter(card => !card.card.hidden).length; // keep the plain text matches
      }
      report(shown + (shown === 1 ? ' product' : ' products') + ' shown.');
    }, 300);
  });
}

async function showShop(basket) {
  const products = await api('/products');
  const quantities = new Map();
  const update = value => {
    quantities.clear();
    for (const line of value.lines) quantities.set(line.id, line.quantity);
    updateCount(value);
    byId('shop-total').textContent = money(value.totalPence);
  };
  update(basket);
  const cards = [];
  const forms = new Map();

  // Adds one more of a product, e.g. from the assistant's suggestions, and keeps its card in step.
  async function addOne(product) {
    if (changingBasket) throw new Error('Please wait for the current basket update.');
    changingBasket = true;
    try {
      const quantity = Math.min((quantities.get(product.id) ?? 0) + 1, 99);
      update(await api('/basket/' + product.id, 'PUT', { quantity }));
      const { input, button } = forms.get(product.id);
      input.value = quantity;
      input.min = '0';
      button.textContent = 'Update';
      report(product.name + ' added. You have ' + quantity + ' in your basket.');
    } finally {
      changingBasket = false;
    }
  }

  for (const product of products) {
    const card = node('article', undefined, 'product');
    cards.push({ card, id: product.id, text: product.name.toLowerCase() });
    const visual = node('div', undefined, 'product-visual');
    if (product.image) {
      visual.append(productImage(product));
    } else {
      visual.append(node('span', 'Photo unavailable', 'placeholder'));
    }
    const details = node('div', undefined, 'product-details');
    const form = quantityForm(product, quantities.get(product.id) ?? 0, update, true);
    forms.set(product.id, { input: form.querySelector('input'), button: form.querySelector('button') });
    details.append(
      node('h3', product.name),
      node('strong', unitPrice(product)),
      form
    );
    card.append(visual, details);
    byId('products').append(card);
  }
  let chat = null;
  try {
    chat = await bindChat({ api, node, products, unitPrice, addOne, report });
  } catch {
    // The shop works without the assistant.
  }
  bindSearch(cards, chat);
}

function removeButton(product) {
  const button = node('button', 'Remove', 'button quiet');
  button.type = 'button';
  button.setAttribute('aria-label', 'Remove ' + product.name);
  button.addEventListener('click', async () => {
    if (changingBasket) {
      report('Please wait for the current basket update.');
      return;
    }
    changingBasket = button.disabled = true;
    const rows = [...byId('basket-items').querySelectorAll('.basket-row')];
    const index = rows.indexOf(button.closest('.basket-row'));
    try {
      showBasket(await api('/basket/' + product.id, 'PUT', { quantity: 0 }));
      report(product.name + ' removed.');
      const inputs = byId('basket-items').querySelectorAll('.basket-row input');
      focusBasket(inputs[index] ?? inputs[index - 1]);
    } catch (error) {
      report(error.message, true);
      button.disabled = false;
    } finally {
      changingBasket = false;
    }
  });
  return button;
}

function showBasket(basket) {
  updateCount(basket);
  const items = byId('basket-items');
  items.replaceChildren();
  byId('basket-total').textContent = money(basket.totalPence);
  byId('checkout').hidden = basket.count === 0;
  byId('clear').disabled = basket.count === 0;
  if (!basket.count) items.append(node('p', 'Your shopping basket is empty.', 'panel'));
  for (const product of basket.lines) {
    const row = node('article', undefined, 'basket-row');
    const thumb = node('div', undefined, 'basket-thumb');
    if (product.image) thumb.append(productImage(product));
    const description = node('div', undefined, 'basket-details');
    description.append(
      node('h3', product.name),
      node('p', unitPrice(product), 'muted'),
      node('p', 'Subtotal ' + money(product.subtotalPence), 'subtotal')
    );
    const actions = node('div', undefined, 'basket-actions');
    actions.append(quantityForm(product, product.quantity, showBasket), removeButton(product));
    row.append(thumb, description, actions);
    items.append(row);
  }
}

function bindBasket(basket) {
  showBasket(basket);
  const clear = byId('clear');
  clear.addEventListener('click', async () => {
    if (changingBasket) return;
    changingBasket = clear.disabled = true;
    try {
      showBasket(await api('/basket', 'DELETE', {}));
      report('Basket cleared.');
      document.querySelector('main .back').focus();
    } catch (error) {
      report(error.message, true);
      clear.disabled = false;
    } finally {
      changingBasket = false;
    }
  });
}

function bindOrder(basket) {
  const summary = byId('order-summary');
  if (!basket.count) {
    summary.append(node('p', 'Your basket is empty.'));
    report('Add produce to your basket to check out.');
    return;
  }
  const list = node('ul', undefined, 'summary-lines');
  for (const item of basket.lines) {
    list.append(node('li', item.quantity + ' × ' + item.name + ' · ' + money(item.subtotalPence)));
  }
  summary.append(list, node('p', money(basket.totalPence), 'total'));
  const form = byId('order-form');
  const submit = byId('place-order');
  const requestId = crypto.randomUUID();
  submit.disabled = false;
  // Editing a field clears its error until the next attempt to place the order.
  form.addEventListener('input', event => showFieldError(event.target, ''));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const address = Object.fromEntries(new FormData(form));
    const { errors } = validateAddress(address);
    showAddressErrors(form, errors);
    if (errors.length) {
      report(errors.length === 1 ? errors[0].message : 'Check the ' + errors.length + ' highlighted fields.', true);
      return;
    }
    submit.disabled = true;
    report('Placing your order…');
    try {
      const order = await api('/orders', 'POST', { requestId, address });
      location.assign('/invoice.html?id=' + encodeURIComponent(order.id));
    } catch (error) {
      report(error.message, true);
      if (error.field) showAddressErrors(form, [{ field: error.field, message: error.message }]);
      submit.disabled = false;
    }
  });
}

// Marks each field that needs fixing, with its message underneath, and moves to the first one.
function showAddressErrors(form, errors) {
  for (const field of form.querySelectorAll('input, select')) showFieldError(field, '');
  for (const { field, message } of errors) showFieldError(form.elements[field], message);
  if (errors.length) form.elements[errors[0].field].focus();
}

function showFieldError(field, message) {
  const error = byId(field.id + '-error');
  if (!error) return;
  error.textContent = message;
  if (message) field.setAttribute('aria-invalid', 'true');
  else field.removeAttribute('aria-invalid');
}

async function showInvoice() {
  const id = new URLSearchParams(location.search).get('id');
  const content = byId('invoice-content');
  if (!id) {
    const orders = await api('/orders');
    if (!orders.length) {
      content.append(node('p', 'You haven’t placed an order yet.', 'panel'));
      return;
    }
    const list = node('div', undefined, 'order-list');
    for (const order of orders) {
      const link = node('a', undefined, 'order-link');
      link.href = '/invoice.html?id=' + encodeURIComponent(order.id);
      link.append(
        node('strong', 'Order ' + order.id.slice(0, 8).toUpperCase()),
        node('span', dateFormat.format(new Date(order.createdAt)) + ' · ' + money(order.totalPence))
      );
      list.append(link);
    }
    content.append(list);
    return;
  }
  const order = await api('/orders/' + encodeURIComponent(id));
  document.title = 'Invoice | eGrocer';
  byId('invoice-heading').textContent = 'Invoice';
  const back = byId('invoice-back');
  back.href = '/invoice.html';
  back.textContent = '← All orders';
  const panel = node('div', undefined, 'panel');
  const address = node('address');
  const delivery = order.address;
  // Orders placed before address lines 1 and 2 existed have a house number and street instead.
  const street = delivery.line1 ? [delivery.line1, delivery.line2] : [delivery.number + ' ' + delivery.street];
  for (const line of [
    [delivery.title, delivery.firstname, delivery.surname].filter(Boolean).join(' '),
    ...street, delivery.city, delivery.postcode, delivery.country
  ].filter(Boolean)) address.append(node('div', line));
  const table = node('table', undefined, 'invoice-table');
  const head = table.createTHead().insertRow();
  for (const label of ['Item', 'Quantity', 'Unit price', 'Subtotal']) {
    const column = node('th', label);
    column.scope = 'col';
    head.append(column);
  }
  const rows = table.createTBody();
  for (const item of order.lines) {
    const row = rows.insertRow();
    for (const value of [item.name, item.quantity, money(item.pricePence), money(item.subtotalPence)]) {
      row.insertCell().textContent = value;
    }
  }
  const print = node('button', 'Print invoice', 'button quiet');
  print.id = 'print-invoice';
  print.type = 'button';
  print.addEventListener('click', () => window.print());
  panel.append(
    node('p', 'Thank you for your order!', 'callout'),
    node('h2', 'Order ' + order.id.slice(0, 8).toUpperCase()),
    node('p', dateFormat.format(new Date(order.createdAt)), 'muted'),
    address, table, node('p', 'Total ' + money(order.totalPence), 'total'),
    node('p', 'Demo order. No payment collected.', 'muted'), print
  );
  content.append(panel);
}

async function start() {
  if (page === 'login') {
    bindAuth();
    return;
  }
  const logout = byId('logout');
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try {
      await api('/logout', 'POST', {});
      location.replace('/login.html');
    } catch (error) {
      report(error.message, true);
      logout.disabled = false;
    }
  });
  const [user, basket] = await Promise.all([api('/me'), api('/basket')]);
  byId('account-email').textContent = user.email;
  updateCount(basket);
  if (page === 'shop') await showShop(basket);
  if (page === 'basket') bindBasket(basket);
  if (page === 'order') bindOrder(basket);
  if (page === 'invoice') await showInvoice();
}

start().catch(error => report(error.message, true));
