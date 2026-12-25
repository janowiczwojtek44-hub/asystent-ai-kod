import type { CSSProperties } from "react";
import { minutesLabel } from "@/lib/booking/time.mjs";
import { axisMinutes, axisPlace } from "@/lib/trades/axis.mjs";
import type { Story, StoryMoment } from "@/lib/trades/stories.mjs";
import { skyColor } from "@/lib/ui/sky.mjs";
import { tidy } from "@/lib/ui/typo.mjs";

const DAY = "2026-05-20";
/** Niebo od jednej chwili do następnej, z kilkoma kolorami po drodze, żeby zachód był różowy, a nie szary. */
const sky = (from: number, to: number) => `linear-gradient(to bottom, ${[0, 1, 2, 3, 4, 5, 6, 7, 8].map(step => skyColor(DAY, axisMinutes(from + (to - from) * step / 8))).join(", ")})`;

function What({ moment }: { moment: StoryMoment }) {
  if (moment.kind === "message") return <><div className="dl-in"><small>{moment.channel}</small><p>{tidy(moment.client)}</p></div><div className="dl-out"><p>{tidy(moment.reply)}</p></div><p className="dl-state">{moment.auto ? "Wysłane automatycznie" : "Szkic czeka na Twoje kliknięcie"}</p></>;
  if (moment.kind === "booking") return <ul className="dl-ticket">{moment.ticket.map(line => <li key={line}>{tidy(line)}</li>)}</ul>;
  return <p className="dl-text">{tidy(moment.text)}</p>;
}

/** Ta sama doba w dwóch kolumnach: co robisz Ty i co w tym czasie robi asystent. Środkiem płynie niebo z tych godzin. */
export default function DayList({ story }: { story: Story }) {
  const { moments, open: [from, to] } = story;
  return <div className="dl">
    <p className="dl-head" aria-hidden="true"><b>Ty</b><span /><b>Asystent</b></p>
    <ol>{moments.map((moment, index) => <li key={moment.at} className={moment.at >= from && moment.at < to ? "" : "is-closed"} style={{ "--sky": sky(axisPlace(moment.at), index + 1 < moments.length ? axisPlace(moments[index + 1].at) : 0.999) } as CSSProperties}>
      <p className="dl-you"><span className="sr-only">Ty: </span>{tidy(moment.you)}</p>
      <p className="dl-at"><time>{minutesLabel(moment.at)}</time></p>
      <div className="dl-bot"><h3>{tidy(moment.title)}</h3><What moment={moment} /></div>
    </li>)}</ol>
  </div>;
}
