// Sztuczny serwer IMAP z kilkoma folderami. Rozumie tylko polecenia, których używa aplikacja.
import { EventEmitter } from "node:events";

/** Dostaje każdą linię od aplikacji i zwraca odpowiedź (albo null). */
export function mailServer(greeting, answer) {
  const lines = [];
  const connect = async (host, port) => {
    const socket = new EventEmitter();
    let pending = "";
    const say = text => { if (text) queueMicrotask(() => socket.emit("data", Buffer.from(text, "utf8"))); };
    socket.write = chunk => {
      pending += chunk;
      for (let end = pending.indexOf("\r\n"); end >= 0; end = pending.indexOf("\r\n")) {
        const line = pending.slice(0, end); pending = pending.slice(end + 2);
        lines.push(line); say(answer(line, lines));
      }
    };
    socket.end = () => {}; socket.destroy = () => {};
    setImmediate(() => say(`${greeting}\r\n`));
    lines.push(`# ${host}:${port}`);
    return socket;
  };
  return { connect, lines };
}

const internal = at => { const [, day, month, year, time] = new Date(at).toUTCString().match(/^\w+, (\d+) (\w+) (\d+) ([\d:]+)/); return `${day}-${month}-${year} ${time} +0000`; };
const inSet = (set, uid) => set.split(",").some(part => { const [from, to = from] = part.split(":").map(Number); return uid >= from && uid <= to; });

/**
 * `folders`: [{ raw: "INBOX", flags: "", mails: [{ uid, at, headers: "From: …", body, answered, gmail, thread }] }].
 * Gmail (`gmail: true`) szuka przez X-GM-RAW i zna numery X-GM-*.
 */
export function mailbox({ folders, gmail = false, separator = "/", refuse = () => false }) {
  let open = null;
  return mailServer("* OK gotowe", line => {
    const [tag, ...rest] = line.split(" "), command = rest.join(" "), ok = `${tag} OK zrobione\r\n`;
    if (refuse(command)) return `${tag} NO odmowa\r\n`;
    if (command.startsWith("LOGIN")) return ok;
    if (command === "LOGOUT") return `* BYE\r\n${ok}`;
    if (command.startsWith("LIST")) return folders.map(folder => folder.literal ? `* LIST (${folder.flags || ""}) "${separator}" {${Buffer.byteLength(folder.raw)}}\r\n${folder.raw}\r\n` : `* LIST (${folder.flags || ""}) "${separator}" "${folder.raw}"\r\n`).join("") + ok;
    if (/^(SELECT|EXAMINE) /.test(command)) {
      const name = command.replace(/^\w+ /, "").replace(/^"|"$/g, "");
      open = folders.find(folder => folder.raw === name);
      return open ? `* OK [UIDVALIDITY 7] ok\r\n${ok}` : `${tag} NO nie ma\r\n`;
    }
    if (command.startsWith("UID SEARCH")) {
      const id = command.match(/X-GM-MSGID (\d+)/)?.[1], to = command.match(/TO "([^"]+)"|to:([^\s"]+)/), address = to?.[1] || to?.[2];
      const found = open.mails.filter(mail => id ? String(mail.gmail) === id : !address || mail.headers.toLowerCase().includes(address));
      return `* SEARCH ${found.map(mail => mail.uid).join(" ")}\r\n${ok}`;
    }
    if (command.startsWith("UID FETCH")) {
      const [, set, what] = command.match(/^UID FETCH (\S+) (.*)$/), mails = open.mails.filter(mail => inSet(set, mail.uid));
      return mails.map((mail, index) => {
        const ids = gmail ? ` X-GM-MSGID ${mail.gmail} X-GM-THRID ${mail.thread || mail.gmail}` : "";
        if (!what.includes("BODY")) return `* ${index + 1} FETCH (UID ${mail.uid}${ids})\r\n`;
        const headers = mail.headers.split("\n").join("\r\n"), raw = what.includes("HEADER") ? `${headers}\r\n\r\n` : `${headers}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${mail.body || "Dzień dobry"}\r\n`;
        // Serwery podają flagi raz przed treścią, raz po niej. Między odpowiedziami bywa też wieść o nowym mailu.
        const before = index % 2 ? "" : ` FLAGS (\\Seen${mail.answered ? " \\Answered" : ""})`, after = index % 2 ? ` FLAGS (\\Seen${mail.answered ? " \\Answered" : ""})` : "";
        return `${index === 1 ? "* 99 EXISTS\r\n" : ""}* ${index + 1} FETCH (UID ${mail.uid}${ids}${before} INTERNALDATE "${internal(mail.at)}" BODY[] {${Buffer.byteLength(raw)}}\r\n${raw}${after})\r\n`;
      }).join("") + ok;
    }
    return `${tag} BAD nie znam\r\n`;
  });
}
