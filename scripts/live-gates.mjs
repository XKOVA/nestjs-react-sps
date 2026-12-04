// Optional live coverage status only. No credentials or network requests are loaded.
console.log(
  'NOT RUN: this command does not run a live driver. Live Auth0/Cognito journeys need your own Console, provider and sandbox configuration.',
);
console.log(
  'Live tests are optional maintenance checks, not release gates. See docs/optional-live-testing.md.',
);
process.exitCode = 2;
