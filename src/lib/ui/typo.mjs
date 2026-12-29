// Dwa razy, bo przy „i o każdej” drugie słowo zaczyna się tam, gdzie skończyło się pierwsze.
const glue = text => text.replace(/(^|[\s(„])([aiouwz]) (?=\S)/giu, "$1$2\u00a0");

/** Polska typografia: jednoliterowe słowa (w, z, o, i, a, u) nie zostają same na końcu wiersza, a liczba nie odrywa się od jednostki. */
export const tidy = text => glue(glue(String(text))).replace(/(\d) (?=(?:zł|m²|min|godz|os|dni|km)(?![a-ząćęłńóśźż]))/giu, "$1\u00a0");
