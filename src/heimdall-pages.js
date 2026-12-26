// Copyright © 2026 FENRIR LLC. All rights reserved.
// Worker-owned staging pages; no user values are interpolated into HTML.
// Keep Saikujō out of public assets so the Worker is the only entry point.
const head = title => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex,nofollow">
  <meta name="referrer" content="no-referrer">
  <title>${title} · B.O.T.D. Hockey</title>
  <link rel="stylesheet" href="/command-center.css?v=heimdall-saikujo-review.1">
  <script type="module" src="/command-center.js?v=heimdall-saikujo-review.1"></script>
</head>
<body>
<header class="topbar">
  <div class="brand"><img src="/botd-logo.webp" alt="" width="48" height="48"><span>B.O.T.D. <small>HOCKEY</small></span></div>
  <span class="environment">STAGING</span>
</header>
<main>`;
const foot = `</main>
<footer><span>© 2026 FENRIR LLC. All rights reserved.</span><span>Heimdall · staging review</span></footer>
</body>
</html>`;

export const HEIMDALL_HTML = head("Heimdall") + `
<section class="hero" aria-labelledby="page-title">
  <p class="eyebrow">BIFRÖST · THE GATE</p>
  <h1 id="page-title">Heimdall</h1>
  <p class="lead">Sign in to enter your Saikujō.</p>
  <div class="status-box">
    <div>
      <span id="session-label" class="session-label">Not checked</span>
      <p id="session-status" role="status" aria-live="polite">Checking your sign-in is required.</p>
    </div>
    <button id="check-session" type="button">Check sign-in</button>
  </div>
  <form id="front-door-form" class="front-door-form" method="post" action="/api/bifrost/front-door" hidden>
    <label for="front-door-email">Email address</label>
    <input id="front-door-email" type="email" autocomplete="username" required disabled>
    <label for="front-door-password">Password</label>
    <input id="front-door-password" type="password" autocomplete="current-password" required disabled>
    <button id="front-door-submit" type="submit" disabled>Sign in</button>
    <a href="/account-recovery">Account recovery</a>
    <a href="/?action=signup">Create an account (existing registration)</a>
  </form>
  <p id="front-door-error" role="alert" class="front-door-error" hidden></p>
  <a id="front-door-continue" class="front-door-continue" href="/" hidden>Continue account verification</a>
  <a id="enter-saikujo" class="front-door-continue" href="/saikujo" hidden>Enter your Saikujō</a>
  <p class="notice">This review uses the existing account provider. Yggdrasil enrollment is not connected yet.</p>
  <noscript><p>JavaScript is required to sign in.</p></noscript>
</section>` + foot;

export const SAIKUJO_HTML = head("Saikujō") + `
<section class="hero" aria-labelledby="page-title">
  <p class="eyebrow">BIFRÖST · YOUR WORKSHOP</p>
  <h1 id="page-title">Welcome to your Saikujō</h1>
  <p class="lead">Heimdall has verified your sign-in.</p>
  <button id="saikujo-signout" type="button">Sign out</button>
  <p id="saikujo-status" class="notice" role="status" aria-live="polite"></p>
  <noscript><p>JavaScript is required to sign out here. <a href="/">Open existing account controls</a>.</p></noscript>
</section>
<section aria-labelledby="workshop-title">
  <h2 id="workshop-title" class="section-title">Your workshop</h2>
  <div class="account-grid">
    <article><h3>Yggdrasil</h3><p>Identity and lineage connection pending.</p></article>
    <article><h3>Academy</h3><p>Training access not connected.</p></article>
    <article><h3>Playbook Studio</h3><p>Coaching access not connected.</p></article>
  </div>
</section>` + foot;
