// Keeping the model API key on Linux, the way command-line tools do (Claude Code, gh, aws): in a
// file under ~/.config/opsyn, a directory only this user can enter (paths.ensurePrivate). It is not
// encrypted, and /status says so; it is never shown, logged or sent anywhere but to the model API.
// No server passwords are kept at all: hosts sign in with ssh-agent and key files.
//
// The kernel stores what encryptString returns; this vault returns the text as is.
const vault = {
  isEncryptionAvailable: () => true,
  encryptString: text => Buffer.from(String(text), 'utf8'),
  decryptString: data => Buffer.from(data).toString('utf8'),
};

module.exports = { vault };
