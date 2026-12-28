// Accepts the certificate question of the page, as a user would.
module.exports = (context) =>
  context.addInitScript(() => setInterval(() => document.querySelector('#trust:not([hidden]) #yes')?.click(), 50));
