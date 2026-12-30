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
  <link rel="stylesheet" href="/command-center.css?v=roots.1">
  <script type="module" src="/command-center.js?v=family.1"></script>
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
    <a href="/account-recovery?from=heimdall">Account recovery</a>
    <a href="/heimdall/register">Create an adult account</a>
  </form>
  <button type="button" id="clear-session" hidden>Sign out of this session</button>
  <p id="front-door-error" role="alert" class="front-door-error" hidden></p>
  <a id="front-door-continue" class="front-door-continue" href="/" hidden>Continue account verification</a>
  <a id="enter-saikujo" class="front-door-continue" href="/saikujo" hidden>Enter your Saikujō</a>
  <p class="notice">This review uses the existing account provider. Adult enrollment requires separate approval.</p>
  <noscript><p>JavaScript is required to sign in.</p></noscript>
</section>` + foot;

export const SAIKUJO_HTML = head("Saikujō") + `
<section class="sanctuary" aria-labelledby="page-title">
  <div class="arrival">
    <div>
      <p class="eyebrow">BIFRÖST &nbsp; / &nbsp; YOUR WORKSHOP</p>
      <h1 id="page-title">Welcome to your Saikujō</h1>
    </div>
    <div class="account-tools">
      <span>Heimdall has verified your sign-in.</span>
      <button id="saikujo-signout" type="button">Sign out</button>
    </div>
  </div>
  <p id="saikujo-status" class="notice" role="status" aria-live="polite"></p>
  <noscript>JavaScript is required to sign out here. <a href="/">Open existing account controls</a>.</noscript>
  <figure class="hearth">
    <img src="/baku-hearth-v1.webp" alt="Baku sleeps beside a fire in the roots of Yggdrasil, under a moonlit canopy." width="1942" height="809">
    <figcaption>
      <p class="eyebrow">THE ROOTS OF YGGDRASIL</p>
      <h2>Baku’s hearth</h2>
      <p>Keep the lesson. Leave the weight by the fire.</p>
      <button type="button" id="sit" aria-haspopup="dialog">Sit with Baku <span aria-hidden="true">↗</span></button>
    </figcaption>
  </figure>
  <dialog id="pause-room" aria-labelledby="pause-title" aria-describedby="pause-prompt">
    <form method="dialog"><button class="leave" autofocus>Close</button></form>
    <p class="eyebrow">BAKU’S HEARTH</p>
    <h2 id="pause-title">A quiet moment</h2>
    <p id="pause-prompt" aria-live="polite" aria-atomic="true"></p>
    <button type="button" id="pause-next">Continue</button>
    <p class="notice">No typing. Nothing is recorded.</p>
  </dialog>
</section>
<section id="private-profile" hidden aria-labelledby="profile-title">
  <h2 id="profile-title" class="section-title">My profile</h2>
  <p>Only you can see these details. Use a nickname if you like.</p>
  <form class="front-door-form" id="profile-form" hidden autocomplete="off" method="post">
    <label for="profile-name">Display name</label>
    <input id="profile-name" required maxlength="48" autocomplete="off" spellcheck="false">
    <label for="profile-position">Hockey position (optional)</label>
    <select id="profile-position">
      <option value="">No preference</option><option value="forward">Forward</option>
      <option value="defense">Defense</option><option value="goalie">Goalie</option>
    </select>
    <label for="profile-shoots">Shooting side (optional)</label>
    <select id="profile-shoots">
      <option value="">No preference</option><option value="left">Left</option><option value="right">Right</option>
    </select>
    <button id="profile-save" type="submit">Create profile</button>
    <button id="profile-cancel" type="button">Discard changes</button>
  </form>
  <p id="profile-status" role="status" aria-live="polite"></p>
  <button id="profile-reload" type="button" hidden>Reload profile</button>
</section>
<section aria-labelledby="workshop-title">
  <h2 id="workshop-title" class="section-title">Your workshop</h2>
  <div class="account-grid roots">
    <article>
      <p class="eyebrow">IDENTITY</p>
      <h3>Yggdrasil</h3>
      <div id="identity-panel" hidden>
        <p id="identity-state" role="status">Checking your identity…</p>
        <button type="button" id="identity-enroll" hidden>Review link</button>
        <div id="identity-consent" hidden>
          <p>This permanently links your signed-in adult account to Yggdrasil. Children, family access and subscriptions stay separate.</p>
          <button type="button" id="identity-accept">Link my adult account</button>
          <button type="button" id="identity-cancel">Cancel</button>
        </div>
        <button type="button" id="identity-check">Check enrollment</button>
      </div>
      <div class="enrollment-held">
        <p id="link-status" role="status">Checking your account link…</p>
        <p>New adult links are closed.</p>
        <section id="family-review" hidden>
          <h4>Link your Academy family</h4>
          <p>Check all three profiles before linking them to Yggdrasil. Each relationship will need verification. This creates no passwords or new access.</p>
          <button type="button" id="family-preview">Review profiles</button>
          <ul id="family-names"></ul>
          <button type="button" id="family-confirm" hidden>Link these three profiles</button>
          <button type="button" id="family-cancel" hidden>Cancel</button>
          <p id="family-result" role="status"></p>
        </section>
      </div>
    </article>
    <article>
      <p class="eyebrow">TRAINING</p>
      <h3>Academy</h3>
      <p>Choose a profile in Academy. A separate sign-in is still required.</p>
      <a id="launch-academy" href="https://academy.botdhockey.com/" referrerpolicy="no-referrer">Open Academy ↗</a>
    </article>
    <article>
      <p class="eyebrow">COACHING</p>
      <h3>Playbook Studio</h3>
      <p>Studio checks your device and coaching access when you enter.</p>
      <a id="launch-studio" href="/">Open Playbook Studio →</a>
    </article>
  </div>
</section>` + foot;

export const REGISTRATION_HTML = head("Create an adult account") + `
<section class="hero">
  <p class="eyebrow">HEIMDALL</p>
  <h1>Create an adult account</h1>
  <p class="lead">For a child’s account, start with a guardian.</p>
  <form id="gate-register" class="front-door-form" method="post" action="/api/bifrost/register">
    <label for="register-email">Email address</label>
    <input id="register-email" type="email" autocomplete="email" required>
    <label for="register-password">Password (at least 15 characters)</label>
    <input id="register-password" type="password" minlength="15" autocomplete="new-password" required>
    <label for="register-repeat">Confirm password</label>
    <input id="register-repeat" type="password" autocomplete="new-password" required>
    <label><input id="register-terms" type="checkbox" required style="width:auto;vertical-align:middle"> I agree to the <a href="https://botdhockey.com/terms/" target="_blank" rel="noopener noreferrer">Terms of Service</a> and acknowledge the <a href="https://botdhockey.com/privacy/" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</label>
    <button>Create account</button>
  </form>
  <form id="gate-confirm" class="front-door-form" method="post" action="/api/bifrost/confirm" hidden>
    <label for="register-code">Eight-digit email code</label>
    <input id="register-code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{8}" required>
    <button>Confirm email</button>
  </form>
  <p id="registration-status" role="status"></p>
  <a href="/heimdall">Back to sign-in</a>
</section>` + foot;
