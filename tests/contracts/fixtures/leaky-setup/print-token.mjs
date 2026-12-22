// Contract fixture: a setup script that prints a coloured debug banner before its JSON,
// which makes the output invalid JSON. The token must never reach tat's reports.
console.log('\u001b[33mdebug: fetching token\u001b[0m');
console.log(JSON.stringify({ token: 'tat-contract-secret-token' }));
