/** Chwilowa awaria na stronie klienta. Link jest dobry, więc prosimy tylko o ponowną próbę. */
export default function ShortBreak() {
  return <main className="book-shell"><div className="book-closed"><h1>Strona na chwilę przestała odpowiadać</h1><p>Twój link jest dobry. Odśwież stronę za minutę albo skontaktuj się z firmą bezpośrednio.</p><a className="primary-button" href="">Odśwież stronę</a></div></main>;
}
