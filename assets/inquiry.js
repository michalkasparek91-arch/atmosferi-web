/* Shared enquiry transport. Confirmation only after the server accepts the message. */
(function () {
  'use strict';
  var endpoint = 'https://paryiowezqlnffanxtnt.supabase.co/functions/v1/atmosferi-submit-inquiry';
  var strings = {
    en: { sending: 'Sending…', success: 'Thank you! Your enquiry was sent. I’ll be in touch.', error: 'Could not send right now. Please email info@atmosferi.com.', invalid: 'Please enter a valid email and a short project description.', saved: 'Your message was saved, but email notification failed. Please also email info@atmosferi.com.', invalidEmail: "Please enter a valid email address.", invalidMessage: "Please describe your project in at least 10 characters." },
    de: { sending: 'Wird gesendet…', success: 'Vielen Dank! Ihre Anfrage wurde gesendet. Ich melde mich bei Ihnen.', error: 'Senden derzeit nicht möglich. Bitte schreiben Sie an info@atmosferi.com.', invalid: 'Bitte geben Sie eine gültige E-Mail-Adresse und eine kurze Projektbeschreibung ein.', saved: 'Ihre Anfrage wurde gespeichert, aber die E-Mail-Benachrichtigung ist fehlgeschlagen. Schreiben Sie bitte auch an info@atmosferi.com.', invalidEmail: "Bitte geben Sie eine gültige E-Mail-Adresse ein.", invalidMessage: "Bitte beschreiben Sie Ihr Projekt mit mindestens 10 Zeichen." },
    fr: { sending: 'Envoi…', success: 'Merci ! Votre demande a été envoyée. Je vous recontacte.', error: "L'envoi est impossible pour le moment. Écrivez à info@atmosferi.com.", invalid: 'Saisissez un e-mail valide et une courte description du projet.', saved: "Votre message est enregistré, mais la notification e-mail a échoué. Écrivez aussi à info@atmosferi.com.", invalidEmail: 'Veuillez saisir une adresse e-mail valide.', invalidMessage: 'Décrivez votre projet en au moins 10 caractères.' },
    nb: { sending: 'Sender…', success: 'Takk! Forespørselen din er sendt. Jeg tar kontakt.', error: 'Kunne ikke sende nå. Skriv gjerne til info@atmosferi.com.', invalid: 'Oppgi en gyldig e-postadresse og en kort prosjektbeskrivelse.', saved: 'Forespørselen ble lagret, men e-postvarslingen feilet. Skriv også til info@atmosferi.com.', invalidEmail: 'Oppgi en gyldig e-postadresse.', invalidMessage: 'Beskriv prosjektet med minst 10 tegn.' },
    cs: { sending: 'Odesílám…', success: 'Děkuji! Poptávka byla odeslána. Brzy se ozvu.', error: 'Odeslání se nezdařilo. Napište prosím na info@atmosferi.com.', invalid: 'Vyplňte platný e-mail a krátký popis projektu.', saved: 'Poptávka se uložila, ale e-mailové upozornění selhalo. Napište prosím také na info@atmosferi.com.', invalidEmail: 'Zadejte prosím platnou e-mailovou adresu.', invalidMessage: 'Popište prosím projekt alespoň 10 znaky.' }
  };
  function language() {
    var lang = (document.documentElement.lang || 'en').toLowerCase();
    return strings[lang] ? lang : 'en';
  }
  function t(key) { return strings[language()][key] || strings.en[key]; }
  function requestId() {
    // Random, per-form, and never written to browser storage.
    return window.crypto && typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID() : null;
  }
  async function send(payload) {
    var response, data;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000)
      });
      try { data = await response.json(); } catch (_) { data = {}; }
    } catch (_) {
      var network = new Error('network_error');
      network.kind = 'error';
      throw network;
    }
    if (!response.ok || !data.ok) {
      var failure = new Error(data.error || 'server_unavailable');
      failure.kind = data.saved ? 'saved' : data.error === 'invalid_email' || data.error === 'message_too_short' ? 'invalid' : 'error';
      throw failure;
    }
    return data;
  }
  window.AtmosferiInquiry = { send: send, t: t, requestId: requestId };
})();
