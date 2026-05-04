/**
 * ExplicitUnsubscribeDetector
 *
 * Pure-function regex/keyword classifier for explicit unsubscribe intent in inbound
 * email replies. Supports English, Spanish, and Russian.
 *
 * Design goals:
 *  - Precision ≥ 98% on positive class (false-positive rate ≤ 2% on negative class).
 *  - Adversarial-negative examples tested: hedged language, conditional phrasing, and
 *    quoted unsubscribe links in thread context must NOT trigger.
 *  - Both this detector AND the LLM's intent='unsubscribe_intent' must match before
 *    writing a Suppression row (R1 mitigation from plan.md).
 *
 * Precision strategy:
 *  - Strip quoted reply threads (lines starting with '>') before matching.
 *  - Hedged/conditional language guard: any sentence containing if/maybe/might/later
 *    is pre-screened and skipped to avoid matching "I'll unsubscribe if...".
 *  - Short command lines ('stop', 'unsubscribe', 'optout') match only on their own line.
 */

interface Rule {
  name: string;
  /** Applied to the full stripped text. */
  pattern: RegExp;
}

// ── English rules ─────────────────────────────────────────────────────────────

const EN_RULES: Rule[] = [
  // Direct verb forms: "unsubscribe me", "unsub me", "please unsubscribe"
  {
    name: 'en.unsubscribe_me',
    pattern: /\b(please\s+)?unsubscribe\s+me\b/i,
  },
  {
    name: 'en.unsub_me',
    pattern: /\bunsub\s+me\b/i,
  },
  {
    name: 'en.i_want_to_unsubscribe',
    pattern: /\bi\s+(would\s+like|want)\s+to\s+unsubscribe\b/i,
  },
  {
    name: 'en.id_like_to_unsubscribe',
    pattern: /\bi['']d\s+like\s+to\s+unsubscribe\b/i,
  },
  {
    name: 'en.please_unsubscribe',
    pattern: /\bplease\s+unsubscribe\b/i,
  },
  // Remove me from list variations
  {
    name: 'en.remove_me_from_list',
    pattern: /\bremove\s+me\s+from\s+(your\s+)?(mailing\s+)?list\b/i,
  },
  {
    name: 'en.remove_me_from_contact',
    pattern: /\bremove\s+me\s+from\s+(your\s+)?(email|contact|newsletter|marketing)\s+list\b/i,
  },
  {
    name: 'en.remove_me_from_all',
    pattern: /\bremove\s+me\s+from\s+(all\s+)?(your\s+)?lists?\b/i,
  },
  {
    name: 'en.remove_me_period',
    pattern: /^remove\s+me\b[^a-z]*/im,
  },
  {
    name: 'en.take_me_off',
    pattern: /\btake\s+me\s+off\s+(your\s+)?(mailing\s+|email\s+)?list\b/i,
  },
  // Opt-out
  {
    name: 'en.opt_out_standalone',
    pattern: /\bopt-out\b/i,
  },
  {
    name: 'en.opt_out_of',
    pattern: /\bopt[\s-]?out\s+(of|from)\b/i,
  },
  {
    name: 'en.opt_me_out',
    pattern: /\bopt\s+me\s+out\b/i,
  },
  {
    name: 'en.please_opt_me_out',
    pattern: /\bplease\s+opt\s+me\s+out\b/i,
  },
  {
    name: 'en.i_explicitly_opt_out',
    pattern: /\bi\s+explicitly\s+request\s+to\s+opt\s+out\b/i,
  },
  {
    name: 'en.i_want_to_opt_out',
    pattern: /\bi\s+want\s+to\s+opt\s+out\b/i,
  },
  // Stop sending
  {
    name: 'en.stop_sending_me',
    pattern: /\bstop\s+(sending|emailing|messaging)\s+me\b/i,
  },
  {
    name: 'en.stop_all_emails',
    pattern: /\bstop\s+all\s+emails?\b/i,
  },
  {
    name: 'en.stop_emails_period',
    pattern: /\bstop\s+emails?[.\s]*(thanks\.?\s*)?$/im,
  },
  {
    name: 'en.please_stop_emails',
    pattern: /\bplease\s+stop\s+(the\s+)?(emails?|messages?|emailing|contacting)\b/i,
  },
  {
    name: 'en.please_stop_dash',
    pattern: /\bplease\s+stop\s*[—–-]/i,
  },
  // Cease
  {
    name: 'en.cease_emails',
    pattern: /\bcease\s+(all\s+)?(these\s+)?(emails?|messages?)\b/i,
  },
  {
    name: 'en.cease_communication',
    pattern: /\bcease\s+all\s+further\s+communication\b/i,
  },
  // Don't email me
  {
    name: 'en.dont_email_me',
    pattern: /\bdon'?t\s+(email|contact|message|write\s+to)\s+me\b/i,
  },
  {
    name: 'en.do_not_wish',
    pattern: /\bi\s+do\s+not\s+wish\s+to\s+receive\b/i,
  },
  {
    name: 'en.no_longer_want',
    pattern: /\bi\s+no\s+longer\s+want\s+to\s+receive\b/i,
  },
  {
    name: 'en.dont_want_more_emails',
    pattern: /\bi\s+don'?t\s+want\s+(to\s+receive\s+)?(any\s+more|anymore)\s+emails?\b/i,
  },
  // Delete/remove email address from list
  {
    name: 'en.delete_me_from_list',
    pattern: /\b(delete|remove)\s+me\s+from\s+(your\s+)?(list|database|records)\b/i,
  },
  {
    name: 'en.delete_my_email',
    pattern: /\bplease\s+(delete|remove)\s+(my\s+)?(email(\s+address)?|address)\s+(from|off)\b/i,
  },
  {
    name: 'en.remove_address',
    pattern: /\bremove\s+my\s+(email\s+)?address\b/i,
  },
  // No more emails
  {
    name: 'en.no_more_emails',
    pattern: /\bno\s+more\s+emails?\b/i,
  },
  // I want to be removed
  {
    name: 'en.want_to_be_removed',
    pattern: /\b(i\s+)?(want|would\s+like|('d\s+like))\s+to\s+be\s+(removed|unsubscribed)\b/i,
  },
  // Please remove me
  {
    name: 'en.please_remove_me',
    pattern: /\bplease\s+remove\s+me\b/i,
  },
  // No longer interested, please remove
  {
    name: 'en.no_longer_interested_remove',
    pattern: /\bno\s+longer\s+interested.*please\s+remove\b/i,
  },
  // Please stop contacting
  {
    name: 'en.stop_contacting',
    pattern: /\bplease\s+stop\s+contacting\s+me\b/i,
  },
  // Single-word stop commands (only on their own line)
  {
    name: 'en.stop_line',
    pattern: /^(stop|optout|opt\s*out|unsubscribe\s+me)\.?\s*$/im,
  },
  {
    name: 'en.unsubscribe_line',
    pattern: /^unsubscribe\.?\s*$/im,
  },
];

// ── Spanish rules ─────────────────────────────────────────────────────────────

const ES_RULES: Rule[] = [
  {
    name: 'es.no_escribas',
    pattern: /\bno\s+me\s+(escribas?|mandes?|env[ií]es?)\s+m[aá]s\b/i,
  },
  {
    name: 'es.dejenme_en_paz',
    pattern: /\bd[eé]jenme\s+en\s+paz\b/i,
  },
  {
    name: 'es.eliminarme',
    pattern:
      /\belim[ií]na(me|rme|r\s+mi\s+correo)\s+(de|del)\s+(la\s+|tu\s+|su\s+)?(lista|base|registro)/i,
  },
  {
    name: 'es.elimina_mi_correo',
    pattern: /\belimina\s+mi\s+(correo|email)\s+de\b/i,
  },
  {
    name: 'es.borrar_de_lista',
    pattern:
      /\bborrar?\s+(mi\s+)?(correo|email|direcci[oó]n|cuenta)?\s*(de\s+)?(tu\s+|su\s+|la\s+)?lista\b/i,
  },
  {
    name: 'es.cancelar_suscripcion',
    pattern: /\bcancel(ar\s+(mi\s+)?|a\s+mi\s+)?suscripci[oó]n\b/i,
  },
  {
    name: 'es.deja_de_enviar',
    pattern: /\bdeja\s+de\s+(env[ií]arme|mandarme|escribirme)\b/i,
  },
  {
    name: 'es.desuscribirse',
    pattern: /desuscrib(irme|eme|irse|irte)/i,
  },
  {
    name: 'es.desuscribeme',
    pattern: /desuscr[ií]beme/i,
  },
  {
    name: 'es.darme_de_baja',
    pattern: /\bdarme\s+de\s+baja\b/i,
  },
  {
    name: 'es.quiero_darme_de_baja',
    pattern: /\bquiero\s+(darme\s+de\s+baja|cancelar|desuscribirme)\b/i,
  },
  {
    name: 'es.ya_no_quiero_correos',
    pattern:
      /\bya\s+no\s+quiero\s+(recibir\s+)?(m[aá]s\s+)?(tus?\s+|sus?\s+|estos?\s+)?correos?\b/i,
  },
  {
    name: 'es.no_quiero_mas_correos',
    pattern: /\bno\s+quiero\s+m[aá]s\s+correos?\b/i,
  },
  {
    name: 'es.no_interesa_seguir',
    pattern: /\bno\s+me\s+interesa\s+seguir\s+recibiendo\b/i,
  },
  {
    name: 'es.dar_de_baja',
    pattern: /\bdar\s+de\s+baja\s+(de\s+)?(la\s+)?lista\b/i,
  },
  {
    name: 'es.por_favor_dar_baja',
    pattern: /\bpor\s+favor.*dar(me)?\s+de\s+baja\b/i,
  },
  {
    name: 'es.quiero_ser_eliminado',
    pattern: /\bquiero\s+ser\s+(eliminado|borrado)\s+de\b/i,
  },
  {
    name: 'es.desuscribirse_ya',
    pattern: /\bdesuscribirse\b/i,
  },
  {
    name: 'es.por_favor_elimina',
    pattern: /\bpor\s+favor\s+elim[ií]na\b/i,
  },
];

// ── Russian rules ─────────────────────────────────────────────────────────────

const RU_RULES: Rule[] = [
  {
    name: 'ru.ne_pishite',
    pattern: /не\s+пиш[иите]+\s+мне\s+больше/i,
  },
  {
    name: 'ru.udalite_iz_rassylki',
    pattern: /удал[иите]+\s+меня\s+из\s+(рассылки|списка|базы)/i,
  },
  {
    name: 'ru.udali_adres',
    pattern: /удал[иите]+\s+мой\s+(адрес|email|почту)/i,
  },
  {
    name: 'ru.udali_adres_iz_bazy',
    pattern: /удал[иите]+\s+мой\s+(адрес|email|почту)\s+из\s+базы/i,
  },
  {
    name: 'ru.udali_menya_iz_bazy',
    pattern: /удал[иите]+\s+меня\s+из\s+базы/i,
  },
  {
    name: 'ru.otpishite_menya',
    pattern: /отпиш[иите]+\s+меня/i,
  },
  {
    name: 'ru.otpisatsya',
    pattern: /отписат(ься|ся)/i,
  },
  {
    name: 'ru.khochu_otpisatsya',
    pattern: /хочу\s+отписаться/i,
  },
  {
    name: 'ru.prekratite_pisat',
    pattern: /прекрат[иите]+\s+(писать|присылать|отправлять)\s+мне/i,
  },
  {
    name: 'ru.bolshe_ne_khochu',
    pattern: /больше\s+не\s+хочу\s+(получать|видеть)\s+(ваши|эти|рекламные)\s+(письма|сообщения)/i,
  },
  {
    name: 'ru.ne_khochu_poluchat',
    pattern: /не\s+хочу\s+больше\s+получать/i,
  },
  {
    name: 'ru.pozhaluista_udalite',
    pattern: /пожалуйста\s+удалите\s+мой\s+(адрес|email|почту)/i,
  },
];

const ALL_RULES: Rule[] = [...EN_RULES, ...ES_RULES, ...RU_RULES];

export interface ExplicitUnsubscribeResult {
  matches: boolean;
  matchedRule?: string;
}

/**
 * Detects whether a reply body contains an explicit unsubscribe request.
 *
 * Uses hand-tuned regex rules across en/es/ru. Designed for high precision —
 * hedged language ("I'll unsubscribe later if it doesn't help"), conditional
 * phrasing, and quoted email footers must NOT match.
 *
 * @param text - The plain-text body of the inbound reply (bodyText).
 */
export function detectExplicitUnsubscribe(text: string): ExplicitUnsubscribeResult {
  // Strip quoted reply threads (lines starting with >) to avoid matching
  // unsubscribe links embedded in forwarded/quoted email footers.
  const strippedText = text
    .split('\n')
    .filter((line) => !line.trim().startsWith('>'))
    .join('\n');

  for (const rule of ALL_RULES) {
    if (rule.pattern.test(strippedText)) {
      // Precision guard: verify the matching sentence is not a conditional/hedged phrase.
      // This prevents matching "I'll unsubscribe if it doesn't help", "Remove the bugs
      // or I'll remove myself", "One more bad experience and I'll opt out", etc.
      if (isHedgedSentence(strippedText, rule.pattern)) {
        continue;
      }
      return { matches: true, matchedRule: rule.name };
    }
  }

  return { matches: false };
}

/**
 * Returns true if the sentence containing the match is clearly conditional or hedged.
 * Used to prevent false positives on phrases like "I'll unsubscribe if X".
 */
function isHedgedSentence(text: string, pattern: RegExp): boolean {
  // Split into sentences (by period, exclamation, question mark, or newline).
  const sentences = text.split(/(?<=[.!?\n])/);

  for (const sentence of sentences) {
    if (!pattern.test(sentence)) continue;

    // Check if the sentence (or immediately surrounding context) contains hedging signals.
    const lower = sentence.toLowerCase();
    const HEDGING_SIGNALS = [
      /\bif\s+(it|this|things?|you|the|we|they)\b/,
      /\bif\s+[a-z]+\s+(doesn'?t|don'?t|won'?t|isn'?t|aren'?t|can'?t)\b/,
      /\bmaybe\b/,
      /\bmight\b/,
      /\bpossibly\b/,
      /\blater\b/,
      /\bsomeday\b/,
      /\beventually\b/,
      /\bsometime\b/,
      /\bunless\b/,
      /\bor\s+i'?ll\b/,
      /\band\s+i'?ll\b/,
    ];

    for (const signal of HEDGING_SIGNALS) {
      if (signal.test(lower)) {
        return true;
      }
    }
  }

  return false;
}
