import { demoAfter, demoConfig, demoDay, type DemoRequest } from "@/lib/booking/demo.mjs";
import { addDays, atWarsaw, dayKey, durationLabel } from "@/lib/booking/time.mjs";
import { recallLabel, tradeByKey } from "@/lib/trades/presets.mjs";
import { tidy } from "@/lib/ui/typo.mjs";

/** Prawdziwa treść przypomnienia dla przykładowej wizyty. Najchętniej takiej, przed którą klient ma się przygotować. */
function reminder(key: string) {
  const now = new Date(), today = dayKey(now), arrival = demoDay(5, today), config = demoConfig(key, now), service = config.services.find(item => item.prep_note) || config.services[0];
  const person = { people: service ? 1 : 2, name: "Karolina Maj", phone: "+48600100200", email: "karolina@example.com", address: service?.place === "client" ? "ul. Polna 4" : "", note: "", details: {}, marketing: false, earlier: false };
  const request: DemoRequest = service ? { ...person, kind: "visit", serviceId: service.id, start: atWarsaw(demoDay(4, today), 780).toISOString() } : { ...person, kind: "stay", roomId: config.resources[0].id, arrival, departure: addDays(arrival, 2), time: "18:00" };
  return demoAfter(config, request, now).remind;
}

/** Co jest gotowe po wybraniu branży. Wszystko pochodzi z tych samych ustawień, których używa aplikacja. */
export default function ReadyMade({ trade: key }: { trade: string }) {
  const trade = tradeByKey(key), letter = reminder(key), recall = trade.services.some(service => service.recall_days);
  return <section className="site-part" id="start" aria-labelledby="start-title"><div className="site-in">
    <h2 id="start-title">Wybierasz branżę i masz gotowe</h2>
    <p className="site-lead">{tidy("Dopisujesz swoje ceny i możesz przyjmować rezerwacje. Nazwy, czasy i treści zmienisz w każdej chwili.")}</p>
    <div className="rm">
      <table>
        {trade.rooms ? <><thead><tr><th scope="col">Pokoje i domki</th><th scope="col">Dla ilu osób</th></tr></thead><tbody>{trade.rooms.map(room => <tr key={room.name}><td>{room.name}</td><td>do {room.capacity}</td></tr>)}</tbody></>
          : <><thead><tr><th scope="col">Usługa</th><th scope="col">Czas</th>{recall && <th scope="col">Zaproszenie na kolejny raz</th>}</tr></thead>
            <tbody>{trade.services.map(service => <tr key={service.name}><td>{service.name}</td><td>{durationLabel(service.duration_min)}</td>{recall && <td>{service.recall_days ? recallLabel(service.recall_days) : <span aria-label="bez zaproszenia">–</span>}</td>}</tr>)}</tbody></>}
      </table>
      <div>
        <h3>Karta klienta pamięta</h3>
        <ul className="rm-card">{trade.fields.map(field => <li key={field.key}><b>{field.label}</b><span>{field.placeholder.replace(/^np\.\s*/, "")}</span></li>)}</ul>
        {letter && <><h3>Przypomnienie wychodzi dzień wcześniej</h3>
          <div className="rm-letter"><b>{letter.subject}</b>{letter.lines.map((line, index) => <p key={index}>{tidy(line)}</p>)}</div></>}
      </div>
    </div>
  </div></section>;
}
