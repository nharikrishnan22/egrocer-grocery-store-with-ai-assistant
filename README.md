# eGrocer

eGrocer is a demo online fruit and vegetable shop with accounts, a basket, checkout, printable invoices, typo-tolerant search and an optional AI shopping assistant. It runs on Node.js and SQLite, and its one npm dependency, `openai`, is used only by the assistant.

The assistant uses a large language model (OpenAI’s `gpt-5.4-mini` by default) with tool calling. The model looks up the catalogue and basket only through read-only tools, and the server checks every reply before showing it.

<!-- Screenshot: the shop page, e.g. docs/shop.png -->
![The eGrocer shop page](docs/shop.png)

## Features

- **Accounts.** Register and sign in with an email address and password. Sessions can be revoked, and repeated sign-in attempts are throttled.
- **Search.** Finds products by name, typo, slang or category, such as “bannana”, “spuds” or “fruit”, without calling a model.
- **Shopping assistant.** An optional chat that answers questions such as “what’s under £1?” or “something for a pie” and suggests products with **Add** buttons. It stays on shopping topics and can’t change prices or the basket.
- **Basket and checkout.** Baskets are saved to your account. The server calculates every price, and if a checkout is submitted twice, only one order is placed.
- **Orders and invoices.** Revisit past orders and print an invoice.

## Why it’s built this way

<!-- Placeholder: why you built eGrocer and what you set out to learn or show. -->

- **Plain Node.js and SQLite.** Node’s built-in HTTP server, `node:sqlite` and test runner cover everything the shop needs, so there is no framework to learn or keep updated. The only dependency is the OpenAI SDK.
- **Search without a model.** Most shoppers type a product name. Answering that instantly and for free leaves the model for the questions that need it.
- **The server decides prices.** Prices are stored in integer pence. The browser sends only product ids and quantities, and each order keeps a copy of its prices so later price changes don’t alter old invoices.

### Challenges

- **Keeping the assistant on topic.** A prompt alone can’t stop a model from answering homework or trivia, so the server also checks every reply. See [Staying on topic](#staying-on-topic).
- **Duplicate checkouts.** A double click or a retry must not place two orders. Each checkout request carries an ID, and repeats of it return the same order.
- **Tests before code.** The HTTP tests were written first and failed until each feature existed. This was done in turn for authentication, then shopping, then the assistant.

### Limitations and next steps

<!-- Placeholder: check these and add your own plans. -->

- The checkout takes no payment, and totals include no VAT.
- The catalogue is a fixed list of eight products, with no admin screen to change it.
- Browser interaction isn’t covered by automated tests.
- The assistant has only an OpenAI adapter. A Claude adapter could be added.

## Install and run

You need Node.js 24.15 or later. Check your version with `node --version`.

### Search only

In the project folder, run:

```sh
npm install
npm start
```

### With the shopping assistant

The assistant needs an OpenAI API key, which you can create at https://platform.openai.com/api-keys. Replace `sk-...` below with your key.

**macOS / Linux (bash or zsh)**

```sh
npm install
export OPENAI_API_KEY="sk-..."
npm start
```

**Windows PowerShell**

```powershell
npm install
$env:OPENAI_API_KEY = "sk-..."
npm start
```

**Windows Command Prompt**

```bat
npm install
set OPENAI_API_KEY=sk-...
npm start
```

These commands set the key only for the current terminal window. To keep it for new windows:

- **macOS / Linux:** add the `export` line to `~/.zshrc` or `~/.bashrc`.
- **Windows:** run `setx OPENAI_API_KEY "sk-..."` once, then open a new terminal.

Never put the key in a file that is committed to the repository.

### After starting

Open http://localhost:3001. If the key was set, the shop page shows an **Ask the assistant** button. Without a key, the shop runs with search only and the button is hidden. Press **Ctrl+C** in the terminal to stop the shop.

You can set other options, such as `OPENAI_MODEL` or `PORT`, in the same way as the key. The database is created at `data/egrocer.sqlite` the first time the shop starts. See [Configuration](#configuration) for other settings.

## How to use

1. Open http://localhost:3001.
2. Select **Create an account**. Enter an email address and choose a password of at least 12 characters. Registering also signs you in.
3. Search for produce by name, for example “carrots”, “bannana” or “fruit”.
4. If the assistant is on, select **Ask the assistant** and ask something like “what’s under £1?”.
5. Add items to your basket. On the **Basket** page, change quantities or remove items.
6. Enter a delivery address and place a demo order.
7. Open **Orders** to revisit an order or print its invoice.
8. Sign out and sign in again to check that your basket and order history are kept.

Use a made-up email address and delivery address when testing. The checkout doesn’t ask for card details or take payment. Totals use the catalogue’s demo prices and don’t include VAT.

<!-- Screenshot: an assistant reply with product suggestions, e.g. docs/assistant.png -->
![The shopping assistant suggesting products](docs/assistant.png)

## Search

Search responds instantly and doesn’t use a model. It matches in two ways:

1. **Names.** A product name, including a typo or slang (“bannana”, “potatos”, “spuds”), returns exactly those products. So does a category on its own, such as “fruit” or “veg”.
2. **Partial names.** Every word of the query must be the start of a product name, so “carr” finds carrots and “cherr” finds cherries.

Questions about meaning, such as “something for a pie”, find nothing here. In that case the shop offers **Ask the assistant**, with the question already filled in.

## Shopping assistant

The assistant sends each message to a language model (OpenAI’s `gpt-5.4-mini` by default). The model answers using three read-only tools in `chat.js`:

| Tool | What it does |
| --- | --- |
| `search_products` | Plain search, plus filters for category and price and a choice of sort order. For example, it can find everything under £1. |
| `view_basket` | Reads the customer’s basket. |
| `show_products` | Attaches product suggestions, which the shop shows with **Add** buttons. |

The model never changes the basket or sets a price. **Add** puts the product in the basket the same way the shop page does, so prices always come from the server. Any product id the model suggests is checked against the catalogue.

Each customer’s conversation is stored in SQLite, so it survives restarts, and **New chat** clears it. Only the last 12 messages are sent with each new one. This keeps every message cheap, however long the conversation gets. A reply can take at most 6 model calls and 25 seconds.

There’s deliberately no daily message limit. To stop scripts from running up costs, a customer can send at most 10 messages in 30 seconds and must wait for each reply before sending the next. A message can be at most 500 characters.

If the model is unavailable, the assistant says so, and search keeps working.

### Staying on topic

The prompt in `chat.js` lists what the assistant may help with: products, prices, the basket, meal ideas using eGrocer produce, and simple sums about eGrocer prices, such as “how much are 3 kg of carrots?”. Everything else, including general maths, homework, coding, writing and trivia, gets one fixed reply: “Sorry, I can only help with shopping at eGrocer…”. The prompt gives examples of both.

A prompt can’t guarantee this, so the server also checks every answer. It replaces a reply with the fixed reply, without product suggestions, if the reply:

- contains the fixed reply’s wording,
- is longer than 700 characters, or
- contains code or maths notation.

Each model call is also capped at 1,000 tokens. That leaves room for reasoning and a short answer, but not for an essay.

### Changing provider

`llm/openai.js` is the only file that knows about OpenAI. It converts the assistant’s messages and tools, which aren’t tied to any provider, into an OpenAI request, and converts the response back. To use another provider, such as Claude, write another adapter with the same shape and select it in `server.js`.

## API reference

All endpoints take and return JSON. Every endpoint except register, login and logout needs the session cookie set when you register or sign in.

| Method | Endpoint | Sign-in needed | Description |
| --- | --- | --- | --- |
| `POST` | `/api/register` | No | Create an account and sign in |
| `POST` | `/api/login` | No | Sign in |
| `POST` | `/api/logout` | No | Sign out and end the session |
| `GET` | `/api/me` | Yes | Get the signed-in customer’s email |
| `GET` | `/api/products` | Yes | List the catalogue |
| `GET` | `/api/search?q=…` | Yes | Search products by name, typo, slang or category |
| `GET` | `/api/basket` | Yes | Get the basket with line subtotals and total |
| `PUT` | `/api/basket/:productId` | Yes | Set an item’s quantity (0 removes it) |
| `DELETE` | `/api/basket` | Yes | Empty the basket |
| `POST` | `/api/orders` | Yes | Check out and place an order |
| `GET` | `/api/orders` | Yes | List past orders, newest first |
| `GET` | `/api/orders/:id` | Yes | Get one order for its invoice |
| `GET` | `/api/chat` | Yes | Get the assistant conversation, and whether the assistant is on |
| `POST` | `/api/chat` | Yes | Send a message to the shopping assistant |
| `DELETE` | `/api/chat` | Yes | Clear the assistant conversation |

## Tests

```sh
npm test                          # all tests
node --test test/shop.test.js     # one file
```

The tests need no API key and run offline. They are HTTP integration tests that start the real server with a temporary SQLite database. A scripted stand-in replaces the model.

| File | Covers |
| --- | --- |
| `test/auth.test.js` | Registration, password checks, session rotation and expiry, throttling and logout |
| `test/shop.test.js` | Catalogue, basket, checkout, input validation, server-side pricing, blocking cross-origin writes, persistence across restarts, per-account access and duplicate checkouts |
| `test/search.test.js` | Name, typo, category and partial-name search, and the assistant’s catalogue filters |
| `test/chat.test.js` | Assistant tool use, saved conversations, privacy, validation, model failures, burst limits and the off-topic check |

Browser interaction and the real model’s answers aren’t covered.

## Project layout

| Path | Purpose |
| --- | --- |
| `server.js` | HTTP routes, page access and request validation |
| `auth.js` | Password hashing with salted scrypt, and revocable sessions |
| `shop.js` | Baskets stored in SQLite, checkout as a single transaction, and saved copies of invoices |
| `search.js` | Plain product search and the assistant’s catalogue filters |
| `chat.js` | Shopping assistant: tools, prompt, saved conversations and burst limits |
| `llm/openai.js` | OpenAI adapter, the only code tied to a provider |
| `http-error.js` | Error type that carries an HTTP status |
| `public/` | Login page and the four shop pages, shared JavaScript, CSS and the product images |
| `test/` | HTTP integration tests and the temporary database setup |

Baskets and invoices belong to a single account. The server stores money as integer pence, and saves a copy of each invoice when it creates the order. Each checkout request carries an ID, so if the same submission arrives more than once, even at the same time, every copy returns the same order. Sessions use a random token in an HttpOnly, SameSite cookie, and the database stores only a hash of the token.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Network interface to listen on |
| `PORT` | `3001` | Port to listen on |
| `DATABASE_PATH` | `data/egrocer.sqlite` | Location of the SQLite database |
| `PUBLIC_ORIGIN` | The request’s host, over HTTP | Set this to the exact public HTTPS origin when the shop runs behind a TLS reverse proxy. Setting it also turns on Secure cookies. |
| `OPENAI_API_KEY` | none | Turns on the shopping assistant |
| `OPENAI_MODEL` | `gpt-5.4-mini` | Model the assistant uses |
| `OPENAI_REASONING_EFFORT` | The model’s default | Optional. For example, `low` gives faster replies. |

Sign-in throttling counts requests by the connecting IP address and the action. Behind a reverse proxy every request seems to come from the proxy, so add rate limiting at the proxy to get per-client limits. Keep the SQLite database on a persistent disk.
