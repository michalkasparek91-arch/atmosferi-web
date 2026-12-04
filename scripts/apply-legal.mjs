import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const copy = {
  "en": {
    "title": "Privacy policy",
    "operator": "Website operator",
    "reg": "Czech business ID (IČO)",
    "country": "Czech Republic",
    "home": "Back to Atmosferi",
    "form": "Information about how your enquiry is processed:",
    "updated": "Updated 4 December 2026",
    "sections": [
      [
        "Controller",
        "Atmosferi is operated by Ing. arch. Michal Kašpárek, a self-employed professional in the Czech Republic. The contact and business identification details are below. For privacy requests, write to info@atmosferi.com."
      ],
      [
        "Enquiries and project communication",
        "When you send an enquiry, we process your name (if provided), email, message, project type, preferences, budget, timeline and other details you choose to provide. The enquiry system also records its source, technical origin, a submission identifier and a hashed IP address for spam prevention and duplicate detection. We use these data to reply, prepare an offer, arrange a call and deliver agreed services. The legal bases are steps towards or performance of a contract (Art. 6(1)(b) GDPR), or our legitimate interest in business communication with representatives of organisations and secure operation (Art. 6(1)(f)). An email and sufficient project information are needed to handle the enquiry; other fields are optional."
      ],
      [
        "Business records and contacts",
        "For agreed projects, we may process contact, contractual, billing and payment information to fulfil contracts, keep legally required tax and accounting records and protect legal claims (Art. 6(1)(b), (c) and (f)). Business contact details may also originate from public professional websites or directories. Where personal data are involved, business-contact administration must be justified by a legitimate interest and the applicable rules for electronic commercial messages must be respected. A publicly available email address is not itself marketing consent. You may object to direct marketing at any time."
      ],
      [
        "Recipients and international transfers",
        "Our website hosting uses Vercel, enquiry storage and processing use Supabase, and enquiry email notifications use Brevo. Where you choose an appointment link, Google Calendar/Meet handles booking or meetings under its own applicable privacy terms. Where necessary, professional advisers, accounting providers and competent authorities may receive data. Providers may process data outside the EEA; such transfers require a valid mechanism under Chapter V GDPR, such as an applicable adequacy decision or standard contractual clauses and any necessary supplementary safeguards. Contact us for details and copies of applicable safeguards."
      ],
      [
        "Storage and retention",
        "Enquiry data are retained while communication or a potential project is active and as necessary to document the outcome or protect legal claims; project and billing records are retained for contractual, statutory and applicable limitation periods. Technical security data are retained according to the security purpose and provider log settings. Contact records should be removed when no longer needed, except for minimal records necessary to honour objections, comply with law or defend claims."
      ],
      [
        "Cookies and browser storage",
        "The website uses browser storage for selected language and interface preferences. Technical data, including IP address and request information, may be processed by hosting and security services. Optional analytics or marketing storage, if introduced, requires prior consent where applicable. External appointment or portfolio links may lead to services with their own privacy and cookie notices. You can clear browser storage in your browser settings."
      ],
      [
        "Your rights",
        "Subject to GDPR conditions, you can request access, rectification, erasure, restriction or portability of your personal data, object to processing based on legitimate interests and withdraw any consent without affecting prior lawful processing. You may object to direct marketing without giving a reason. Write to info@atmosferi.com. You can also lodge a complaint with the Czech Office for Personal Data Protection (ÚOOÚ) or another competent supervisory authority."
      ]
    ]
  },
  "cs": {
    "title": "Ochrana osobních údajů",
    "operator": "Provozovatel webu",
    "reg": "IČO",
    "country": "Česká republika",
    "home": "Zpět na Atmosferi",
    "form": "Informace o zpracování údajů z poptávky:",
    "updated": "Aktualizováno 4. prosince 2026",
    "sections": [
      [
        "Správce osobních údajů",
        "Atmosferi provozuje Ing. arch. Michal Kašpárek, podnikající fyzická osoba v České republice. Identifikační a kontaktní údaje jsou uvedeny níže. Ve věcech ochrany osobních údajů pište na info@atmosferi.com."
      ],
      [
        "Poptávky a projektová komunikace",
        "Při odeslání poptávky zpracováváme jméno (pokud je uvedeno), e-mail, zprávu, typ projektu, požadavky, rozpočet, časový plán a další dobrovolně sdělené údaje. Systém eviduje také zdroj poptávky, technický původ požadavku, identifikátor odeslání a hash IP adresy pro ochranu před spamem a duplicitami. Údaje slouží k odpovědi, přípravě nabídky, sjednání hovoru a realizaci zakázky. Právním základem je jednání o smlouvě či plnění smlouvy (čl. 6 odst. 1 písm. b GDPR), případně oprávněný zájem na komunikaci se zástupci organizací a bezpečnosti (písm. f). Pro vyřízení poptávky potřebujeme e-mail a dostatečné informace o projektu; další údaje jsou dobrovolné."
      ],
      [
        "Zakázky a obchodní kontakty",
        "U sjednaných zakázek můžeme zpracovávat kontaktní, smluvní, fakturační a platební údaje pro plnění smlouvy, zákonných daňových a účetních povinností a ochranu právních nároků (čl. 6 odst. 1 písm. b, c a f GDPR). Obchodní kontakty mohou pocházet také z veřejných profesních webů a adresářů. Pokud jde o osobní údaje, evidence obchodních kontaktů musí být odůvodněna oprávněným zájmem a musí být dodržena pravidla pro elektronická obchodní sdělení. Veřejně dostupný e-mail sám o sobě není souhlasem s marketingem. Proti přímému marketingu lze kdykoli vznést námitku."
      ],
      [
        "Příjemci a předávání údajů",
        "Web je hostován prostřednictvím Vercel, poptávky zpracovává a ukládá Supabase a e-mailová upozornění zajišťuje Brevo. Pokud využijete odkaz na rezervaci schůzky, Google Calendar/Meet zajišťuje rezervaci nebo hovor podle vlastních příslušných podmínek ochrany soukromí. V nezbytném rozsahu mohou údaje získat odborní poradci, poskytovatelé účetních služeb a příslušné orgány. Poskytovatelé mohou zpracovávat údaje mimo EHP; takové předávání vyžaduje platný mechanismus podle kapitoly V GDPR, například příslušné rozhodnutí o odpovídající ochraně nebo standardní smluvní doložky a případná doplňková opatření. Informace a kopie příslušných záruk lze vyžádat e-mailem."
      ],
      [
        "Doba uchování",
        "Poptávky uchováváme po dobu aktivní komunikace nebo přípravy zakázky a po dobu nezbytnou pro doložení jejího výsledku či ochranu právních nároků. Smluvní a fakturační dokumenty se uchovávají podle smluvních a zákonných povinností a příslušných promlčecích lhůt. Technické bezpečnostní údaje se uchovávají s ohledem na bezpečnostní účel a nastavení logů poskytovatelů. Kontakty mají být odstraněny, jakmile nejsou potřebné, s výjimkou minimálních údajů nezbytných pro respektování námitek, zákonných povinností nebo ochranu nároků."
      ],
      [
        "Cookies a úložiště prohlížeče",
        "Web využívá úložiště prohlížeče k zapamatování zvoleného jazyka a nastavení rozhraní. Technické údaje včetně IP adresy a informací o požadavku mohou zpracovávat hostingové a bezpečnostní služby. Případné budoucí nepovinné analytické či marketingové ukládání vyžaduje předchozí souhlas, pokud jej stanoví zákon. Externí rezervační odkazy a ukázky mohou vést ke službám s vlastními pravidly. Úložiště prohlížeče lze vymazat v jeho nastavení."
      ],
      [
        "Vaše práva",
        "Za podmínek GDPR máte právo na přístup, opravu, výmaz, omezení zpracování, přenositelnost údajů, námitku proti zpracování na základě oprávněného zájmu a odvolání případného souhlasu bez vlivu na předchozí zákonné zpracování. Proti přímému marketingu lze vznést námitku bez udání důvodu. Žádosti zasílejte na info@atmosferi.com. Máte také právo podat stížnost u Úřadu pro ochranu osobních údajů (ÚOOÚ) nebo jiného příslušného dozorového úřadu."
      ]
    ]
  },
  "de": {
    "title": "Datenschutzerklärung",
    "operator": "Websitebetreiber",
    "reg": "Tschechische Unternehmens-ID (IČO)",
    "country": "Tschechische Republik",
    "home": "Zurück zu Atmosferi",
    "form": "Informationen zur Verarbeitung Ihrer Anfrage:",
    "updated": "Aktualisiert am 4. Dezember 2026",
    "sections": [
      [
        "Verantwortlicher",
        "Atmosferi wird von Ing. arch. Michal Kašpárek, einem Selbstständigen in der Tschechischen Republik, betrieben. Kontakt- und Unternehmensdaten finden Sie unten. Datenschutzanfragen: info@atmosferi.com."
      ],
      [
        "Anfragen und Projektkommunikation",
        "Wir verarbeiten freiwillig angegebenen Namen, E-Mail, Nachricht, Projektart, Anforderungen, Budget, Zeitplan und weitere Angaben. Das Anfragesystem speichert auch Quelle, technischen Ursprung, eine Übermittlungs-ID und einen IP-Hash zur Spam- und Duplikatabwehr. Die Daten dienen der Beantwortung, Angebotserstellung, Terminvereinbarung und Durchführung vereinbarter Leistungen. Rechtsgrundlagen sind vorvertragliche Maßnahmen und Vertragserfüllung (Art. 6 Abs. 1 lit. b DSGVO) sowie berechtigte Interessen an der Kommunikation mit Unternehmensvertretern und Sicherheit (lit. f). E-Mail und ausreichende Projektinformationen sind erforderlich; weitere Angaben sind freiwillig."
      ],
      [
        "Geschäftsunterlagen und Kontakte",
        "Bei Aufträgen verarbeiten wir Kontakt-, Vertrags-, Rechnungs- und Zahlungsdaten zur Vertragserfüllung, Erfüllung gesetzlicher Steuer- und Buchführungspflichten und Rechtsverteidigung (Art. 6 Abs. 1 lit. b, c und f DSGVO). Geschäftskontakte können auch aus öffentlichen beruflichen Websites und Verzeichnissen stammen. Die Verarbeitung personenbezogener Geschäftskontakte erfordert eine Rechtfertigung durch berechtigte Interessen; Vorschriften für elektronische Werbung sind zu beachten. Eine öffentlich zugängliche E-Mail-Adresse ist keine Werbeeinwilligung. Direktwerbung kann jederzeit widersprochen werden."
      ],
      [
        "Empfänger und Übermittlungen",
        "Vercel dient dem Hosting, Supabase der Verarbeitung und Speicherung von Anfragen und Brevo dem Versand von E-Mail-Benachrichtigungen. Bei freiwilliger Nutzung eines Terminlinks verarbeitet Google Calendar/Meet Buchungen oder Gespräche nach seinen einschlägigen Datenschutzbedingungen. Erforderlichenfalls erhalten Berater, Buchhaltungsdienstleister und zuständige Behörden Daten. Anbieter können Daten außerhalb des EWR verarbeiten; Übermittlungen erfordern eine gültige Grundlage nach Kapitel V DSGVO, etwa einen anwendbaren Angemessenheitsbeschluss oder Standardvertragsklauseln und erforderliche ergänzende Maßnahmen. Informationen und Kopien der einschlägigen Garantien sind per E-Mail erhältlich."
      ],
      [
        "Speicherdauer",
        "Anfragen werden während der laufenden Kommunikation oder Projektvorbereitung und soweit zur Dokumentation des Ergebnisses oder Rechtsverteidigung erforderlich gespeichert. Vertrags- und Rechnungsunterlagen unterliegen vertraglichen und gesetzlichen Pflichten sowie Verjährungsfristen. Technische Sicherheitsdaten richten sich nach dem Sicherheitszweck und den Protokolleinstellungen der Anbieter. Nicht mehr benötigte Kontakte sollen gelöscht werden, außer erforderlichen Mindestdaten zur Beachtung von Widersprüchen, gesetzlichen Pflichten oder Rechtsansprüchen."
      ],
      [
        "Cookies und Browserspeicher",
        "Der Browserspeicher merkt sich Sprache und Oberflächeneinstellungen. Hosting- und Sicherheitsdienste können technische Daten wie IP-Adresse und Anfrageinformationen verarbeiten. Bei Einführung optionaler Analyse- oder Marketing-Speicherung ist gegebenenfalls vorherige Einwilligung erforderlich. Externe Termin- und Portfolio-Links können zu Diensten mit eigenen Hinweisen führen. Browserspeicher lässt sich in den Browsereinstellungen löschen."
      ],
      [
        "Ihre Rechte",
        "Nach Maßgabe der DSGVO bestehen Rechte auf Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit, Widerspruch gegen Verarbeitung aufgrund berechtigter Interessen und Widerruf einer Einwilligung ohne Auswirkung auf die bisherige Rechtmäßigkeit. Direktwerbung kann ohne Begründung widersprochen werden. Schreiben Sie an info@atmosferi.com. Beschwerden sind beim tschechischen Datenschutzamt (ÚOOÚ) oder einer anderen zuständigen Aufsichtsbehörde möglich."
      ]
    ]
  },
  "fr": {
    "title": "Politique de confidentialité",
    "operator": "Éditeur du site",
    "reg": "Identifiant d'entreprise tchèque (IČO)",
    "country": "République tchèque",
    "home": "Retour à Atmosferi",
    "form": "Informations sur le traitement de votre demande :",
    "updated": "Mis à jour le 4 décembre 2026",
    "sections": [
      [
        "Responsable du traitement",
        "Atmosferi est exploité par Ing. arch. Michal Kašpárek, travailleur indépendant en République tchèque. Ses coordonnées et informations professionnelles figurent ci-dessous. Pour toute demande relative aux données : info@atmosferi.com."
      ],
      [
        "Demandes et projets",
        "Nous traitons le nom fourni, l'adresse e-mail, le message, le type de projet, les besoins, le budget, le calendrier et les autres renseignements communiqués. Le système enregistre aussi la source, l'origine technique, un identifiant d'envoi et un hachage de l'adresse IP pour éviter les abus et doublons. Ces données servent à répondre, établir un devis, organiser un appel et réaliser les prestations convenues. Les bases juridiques sont les mesures précontractuelles et le contrat (art. 6, par. 1, b du RGPD), ainsi que l'intérêt légitime de communiquer avec les représentants d'organisations et de sécuriser le service (f). L'e-mail et des informations suffisantes sur le projet sont nécessaires ; les autres champs sont facultatifs."
      ],
      [
        "Documents et contacts professionnels",
        "Les données contractuelles, de contact, de facturation et de paiement servent à l'exécution des contrats, aux obligations fiscales et comptables et à la défense des droits (art. 6, par. 1, b, c et f). Des contacts professionnels peuvent provenir de sites et annuaires professionnels publics. Le traitement de données personnelles à cette fin doit être justifié par un intérêt légitime et respecter les règles relatives à la prospection électronique. Une adresse publique ne vaut pas consentement à la prospection. Vous pouvez vous opposer à la prospection directe à tout moment."
      ],
      [
        "Destinataires et transferts",
        "Vercel héberge le site, Supabase traite et conserve les demandes et Brevo transmet les notifications par e-mail. Si vous choisissez un lien de réservation, Google Calendar/Meet gère les rendez-vous ou appels selon ses conditions de confidentialité applicables. Des conseillers, prestataires comptables et autorités compétentes peuvent recevoir les données nécessaires. Les prestataires peuvent traiter les données hors EEE ; ces transferts exigent un mécanisme valable au titre du chapitre V du RGPD, par exemple une décision d'adéquation applicable ou des clauses contractuelles types et les mesures complémentaires nécessaires. Contactez-nous pour obtenir des informations et copies des garanties applicables."
      ],
      [
        "Conservation",
        "Les demandes sont conservées pendant les échanges ou la préparation du projet et le temps nécessaire pour documenter leur résultat ou défendre des droits. Les documents contractuels et comptables suivent les obligations légales et contractuelles et les délais de prescription applicables. Les données de sécurité suivent leur finalité et la configuration des journaux des prestataires. Les contacts devenus inutiles doivent être supprimés, sauf données minimales nécessaires au respect des oppositions, obligations légales ou droits."
      ],
      [
        "Cookies et stockage du navigateur",
        "Le stockage du navigateur mémorise la langue et les préférences d'interface. Les services d'hébergement et de sécurité peuvent traiter l'adresse IP et des informations techniques. Tout stockage facultatif à des fins d'analyse ou de marketing, s'il est introduit, nécessite le consentement préalable lorsqu'il est requis. Les liens externes de réservation et de portfolio peuvent mener à des services disposant de leurs propres règles. Le stockage peut être effacé dans les paramètres du navigateur."
      ],
      [
        "Vos droits",
        "Dans les conditions du RGPD, vous disposez de droits d'accès, rectification, effacement, limitation, portabilité, opposition au traitement fondé sur l'intérêt légitime et retrait du consentement sans effet rétroactif. Vous pouvez vous opposer à la prospection directe sans motif. Écrivez à info@atmosferi.com. Vous pouvez saisir l'autorité tchèque de protection des données (ÚOOÚ) ou une autre autorité de contrôle compétente."
      ]
    ]
  },
  "nb": {
    "title": "Personvernerklæring",
    "operator": "Nettstedets ansvarlige",
    "reg": "Tsjekkisk organisasjons-ID (IČO)",
    "country": "Tsjekkia",
    "home": "Tilbake til Atmosferi",
    "form": "Informasjon om behandling av forespørselen din:",
    "updated": "Oppdatert 4. desember 2026",
    "sections": [
      [
        "Behandlingsansvarlig",
        "Atmosferi drives av Ing. arch. Michal Kašpárek, selvstendig næringsdrivende i Tsjekkia. Kontakt- og virksomhetsopplysninger står nedenfor. Personvernspørsmål: info@atmosferi.com."
      ],
      [
        "Forespørsler og prosjektkommunikasjon",
        "Vi behandler oppgitt navn, e-post, melding, prosjekttype, behov, budsjett, tidsplan og andre opplysninger du gir. Systemet registrerer også kilden, teknisk opprinnelse, en innsending-ID og en hashet IP-adresse for å hindre spam og duplikater. Opplysningene brukes til å svare, utarbeide tilbud, avtale møter og levere avtalte tjenester. Behandlingsgrunnlaget er tiltak før og gjennomføring av avtale (GDPR art. 6 nr. 1 b), eller berettiget interesse i kommunikasjon med virksomhetsrepresentanter og sikkerhet (f). E-post og tilstrekkelig prosjektinformasjon er nødvendig; øvrige felt er frivillige."
      ],
      [
        "Forretningsdokumenter og kontakter",
        "Ved avtalte prosjekter behandles kontakt-, kontrakts-, faktura- og betalingsopplysninger for å oppfylle avtaler, skatte- og regnskapsplikter og ivareta rettskrav (art. 6 nr. 1 b, c og f). Forretningskontakter kan også komme fra offentlige faglige nettsider og kataloger. Behandling av personopplysninger i slike kontakter må begrunnes i berettiget interesse og følge reglene for elektronisk markedsføring. Offentlig e-postadresse er ikke samtykke. Du kan når som helst protestere mot direkte markedsføring."
      ],
      [
        "Mottakere og overføringer",
        "Vercel brukes til hosting, Supabase til behandling og lagring av forespørsler og Brevo til e-postvarsler. Dersom du velger en bestillingslenke, håndterer Google Calendar/Meet bestilling eller møter etter sine relevante personvernvilkår. Rådgivere, regnskapsleverandører og myndigheter kan motta nødvendige opplysninger. Leverandører kan behandle opplysninger utenfor EØS; overføringer krever gyldig grunnlag etter GDPR kapittel V, for eksempel en relevant adekvansbeslutning eller standard personvernbestemmelser og nødvendige tilleggstiltak. Kontakt oss for informasjon og kopi av gjeldende garantier."
      ],
      [
        "Lagringstid",
        "Forespørsler lagres mens kommunikasjon eller prosjektforberedelse pågår og så lenge det er nødvendig for å dokumentere utfallet eller ivareta rettskrav. Kontrakts- og fakturadokumenter følger lov- og avtalekrav og aktuelle foreldelsesfrister. Sikkerhetsdata følger sikkerhetsformålet og leverandørenes logginnstillinger. Kontakter som ikke lenger er nødvendige, skal slettes, bortsett fra minimumsopplysninger som er nødvendige for å respektere protester, lovkrav eller rettskrav."
      ],
      [
        "Informasjonskapsler og nettleserlagring",
        "Nettleserlagring husker valgt språk og grensesnittpreferanser. Hosting- og sikkerhetstjenester kan behandle IP-adresse og tekniske forespørselsdata. Eventuell fremtidig valgfri analyse- eller markedsføringslagring krever forhåndssamtykke der dette er påkrevd. Eksterne bestillings- og porteføljelenker kan føre til tjenester med egne personvernregler. Nettleserlagring kan slettes i innstillingene."
      ],
      [
        "Dine rettigheter",
        "Etter vilkårene i GDPR kan du kreve innsyn, retting, sletting, begrensning og dataportabilitet, protestere mot behandling basert på berettiget interesse og trekke tilbake samtykke uten virkning for tidligere lovlig behandling. Du kan protestere mot direkte markedsføring uten begrunnelse. Skriv til info@atmosferi.com. Du kan klage til den tsjekkiske personvernmyndigheten (ÚOOÚ) eller annen kompetent tilsynsmyndighet."
      ]
    ]
  }
};
const name = 'Ing. arch. Michal Kašpárek';
const address = 'Heřmanická 2041, 735 32 Rychvald';
const businessId = '20645899';
const email = 'info@atmosferi.com';
const origin = 'https://www.atmosferi.com';
const locales = Object.keys(copy);
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const local = lang => locales.includes(lang) ? lang : 'en';
const route = lang => '/privacy' + (lang === 'en' ? '' : '-' + lang) + '.html';
const info = lang => {
 const t = copy[lang];
 return '<strong>'+esc(t.operator)+':</strong> '+esc(name)+' · '+esc(address)+', '+esc(t.country)+' · '+esc(t.reg)+': '+businessId+' · <a href="mailto:'+email+'">'+email+'</a>';
};
const policyLink = lang => '<a data-legal-link href="'+route(lang)+'">'+esc(copy[lang].title)+'</a>';
const legal = lang => '<div class="at-legal" data-legal-footer data-no-i18n><span data-legal-identity>'+info(lang)+'</span>'+policyLink(lang)+'</div>';
const formNotice = lang => '<p class="at-legal-notice" data-legal-notice data-no-i18n><span data-legal-form-label>'+esc(copy[lang].form)+'</span> '+policyLink(lang)+'</p>';
const css = '<link rel="stylesheet" href="/assets/legal.css">';
const js = '<script src="/assets/legal-locale.js" defer></script>';

function patch(html,file) {
 const lang = local(html.match(/<html\b[^>]*\blang=["']([^"']+)/i)?.[1]);
 if(!/<body\b/i.test(html)||!/<\/body>/i.test(html)) return html;
 if(html.includes('data-legal-footer')) return html;
 const block = legal(lang);
 html = /<\/footer>/i.test(html) ? html.replace(/<\/footer>/gi,block+'\n</footer>') : html.replace(/<\/body>/i,'<footer class="at-legal-standalone">'+block+'</footer>\n</body>');
 // Only real enquiry forms, not portfolio/demo UI or other form controls.
 html = html.replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, form => {
  if(!/\bid=["'](?:contact-form|brief|agencyForm)["']/i.test(form)) return form;
  return form.replace(/<button\b[^>]*\btype=["']submit["'][^>]*>/i,m=>formNotice(lang)+m);
 });
 html = html.replace(/<\/head>/i,css+'\n</head>').replace(/<\/body>/i,js+'\n</body>');
 assert(html.includes('data-legal-footer'),file+': missing operator footer');
 return html;
}

function policy(lang) {
 const t=copy[lang], url=origin+route(lang);
 const nav=locales.map(l=>'<a lang="'+l+'" href="'+route(l)+'"'+(l===lang?' aria-current="page"':'')+'>'+esc({en:'English',cs:'Česky',de:'Deutsch',fr:'Français',nb:'Norsk'}[l])+'</a>').join(' ');
 return '<!doctype html>\n<html lang="'+lang+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(t.title)+' | Atmosferi°</title><meta name="robots" content="noindex, follow"><link rel="canonical" href="'+url+'"><link rel="stylesheet" href="/assets/site.css">'+css+'<link rel="icon" href="/favicon-32.png"></head><body class="at-policy"><main class="at-policy-main"><header><a class="at-policy-brand" href="/?lang='+lang+'">Atmosferi°</a><nav aria-label="Language">'+nav+'</nav></header><h1>'+esc(t.title)+'</h1><p class="at-policy-date">'+esc(t.updated)+'</p><p>'+info(lang)+'</p>'+t.sections.map(([h,p])=>'<section><h2>'+esc(h)+'</h2><p>'+esc(p)+'</p></section>').join('')+'<p><a href="https://uoou.gov.cz/">ÚOOÚ</a> · <a href="https://eur-lex.europa.eu/eli/reg/2016/679/oj">GDPR</a></p><p><a href="/?lang='+lang+'">'+esc(t.home)+'</a></p></main><footer>'+legal(lang)+'</footer></body></html>\n';
}

// Verify the transformer before modifying the copied deployment files.
const sample='<html lang="cs"><head></head><body><form id="brief"><button type="submit">Send</button></form><footer>Original</footer></body></html>';
const changed=patch(sample,'sample.html');
assert(changed.includes(businessId)&&changed.includes(route('cs'))&&changed.includes('data-legal-notice')&&changed.includes('Original'));
assert.equal(patch(changed,'sample.html'),changed);
assert(patch('<html><head></head><body>Content</body></html>','no-footer.html').includes('at-legal-standalone'));
const dir=process.argv[2]||'_vercel_out';
assert(fs.existsSync(path.join(dir,'index.html')),'Expected copied public website');
const excluded=new Set(['email-templates.html','extracted_html.html','index-print.html']);
let count=0, notices=0;
for(const file of fs.readdirSync(dir).filter(f=>f.endsWith('.html')&&!excluded.has(f)&&!/^privacy(?:-[a-z]+)?\.html$/.test(f))){
 const p=path.join(dir,file), before=fs.readFileSync(p,'utf8'), after=patch(before,file);
 if(after!==before){fs.writeFileSync(p,after);count++;if(after.includes('data-legal-notice'))notices++;}
}
for(const lang of locales) fs.writeFileSync(path.join(dir,route(lang).slice(1)),policy(lang));
assert(count>0,'No public pages updated');
for(const f of ['index.html','contact.html','start.html','for-agencies.html']){
 const h=fs.readFileSync(path.join(dir,f),'utf8');
 assert(h.includes('data-legal-footer'),f+': legal footer missing');
 if(f!=='index.html')assert(h.includes('data-legal-notice'),f+': privacy notice missing');
}
console.log('Legal information: '+count+' public HTML pages, '+notices+' enquiry forms, '+locales.length+' privacy languages.');
