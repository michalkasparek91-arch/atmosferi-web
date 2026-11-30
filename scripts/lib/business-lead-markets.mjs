export const germanCityAliases = {
  München: ['Munich'], Köln: ['Cologne'], Hannover: ['Hanover'], Nürnberg: ['Nuremberg'], Hameln: ['Hamelin'],
};

export const cityAliasesByCountry = {
  DE: germanCityAliases, CZ: { Praha:['Praze','Prague'], Plzeň:['Plzni','Pilsen'] },
  SK: { Bratislava:['Bratislave'], Košice:['Košiciach'] }, AT: { Wien:['Vienna','Vídeň'] },
  CH: { Zürich:['Zurich'] }, PL: { Warszawa:['Warsaw'], Kraków:['Krakow','Cracow'], Wrocław:['Wroclaw'] },
};

export const markets = {
  CZ: ['cs', 'Česko', ['Praha', 'Brno', 'Ostrava', 'Plzeň'], ['marketingová agentura', 'architektonické studio', 'realitní developer'], ['/kontakt', '/kontakty']],
  SK: ['sk', 'Slovensko', ['Bratislava', 'Košice', 'Žilina'], ['marketingová agentúra', 'architektonické štúdio', 'realitný developer'], ['/kontakt', '/kontakty']],
  DE: ['de', 'Německo', ['Berlin', 'Hamburg', 'München', 'Frankfurt am Main'], ['Marketingagentur', 'Architekturbüro', 'Immobilien Projektentwickler'], ['/kontakt', '/impressum']],
  AT: ['de', 'Rakousko', ['Wien', 'Graz', 'Linz', 'Salzburg'], ['Marketingagentur', 'Architekturbüro', 'Immobilien Projektentwickler'], ['/kontakt', '/impressum']],
  CH: ['de', 'Švýcarsko', ['Zürich', 'Bern', 'Basel'], ['Marketingagentur', 'Architekturbüro', 'Immobilien Projektentwickler'], ['/kontakt', '/impressum']],
  PL: ['pl', 'Polsko', ['Warszawa', 'Kraków', 'Wrocław'], ['agencja marketingowa', 'pracownia architektoniczna', 'deweloper nieruchomości'], ['/kontakt']],
  HU: ['hu', 'Maďarsko', ['Budapest', 'Debrecen', 'Szeged'], ['marketing ügynökség', 'építész iroda', 'ingatlanfejlesztő'], ['/kapcsolat']],
  GB: ['en', 'Spojené království', ['London', 'Manchester', 'Birmingham'], ['marketing agency', 'architecture practice', 'property developer'], ['/contact', '/contact-us']],
  US: ['en', 'USA', ['New York', 'Chicago', 'Los Angeles'], ['marketing agency', 'architecture firm', 'real estate developer'], ['/contact', '/contact-us']],
  FR: ['fr', 'Francie', ['Paris', 'Lyon', 'Marseille'], ['agence marketing', 'agence architecture', 'promoteur immobilier'], ['/contact', '/nous-joindre']],
  // [language, Czech name, largest cities, Atmosferi terms (marketing, architecture, developer), contact pages to try]
  RS: ['sr', 'Srbsko', ['Beograd', 'Novi Sad', 'Niš'], ['marketinška agencija', 'arhitektonski biro', 'investitor nekretnina'], ['/kontakt', '/kontakti', '/o-nama']],
  HR: ['hr', 'Chorvatsko', ['Zagreb', 'Split', 'Rijeka'], ['marketinška agencija', 'arhitektonski ured', 'investitor nekretnina'], ['/kontakt', '/kontakti', '/o-nama']],
  SI: ['sl', 'Slovinsko', ['Ljubljana', 'Maribor', 'Celje'], ['marketinška agencija', 'arhitekturni biro', 'investitor nepremičnin'], ['/kontakt', '/kontakti', '/o-nas']],
  BA: ['bs', 'Bosna a Hercegovina', ['Sarajevo', 'Banja Luka', 'Tuzla'], ['marketinška agencija', 'arhitektonski biro', 'investitor nekretnina'], ['/kontakt', '/kontakti', '/o-nama']],
  ME: ['sr', 'Černá Hora', ['Podgorica', 'Nikšić', 'Budva'], ['marketinška agencija', 'arhitektonski biro', 'investitor nekretnina'], ['/kontakt', '/kontakti', '/o-nama']],
  MK: ['mk', 'Severní Makedonie', ['Skopje', 'Bitola', 'Kumanovo'], ['маркетинг агенција', 'архитектонско биро', 'инвеститор'], ['/kontakt', '/contact', '/kontakti']],
  RO: ['ro', 'Rumunsko', ['București', 'Cluj-Napoca', 'Timișoara'], ['agenție de marketing', 'birou de arhitectură', 'dezvoltator imobiliar'], ['/contact', '/contacte', '/despre-noi']],
  BG: ['bg', 'Bulharsko', ['Sofia', 'Plovdiv', 'Varna'], ['маркетингова агенция', 'архитектурно бюро', 'строителен инвеститор'], ['/kontakti', '/contact', '/kontakt']],
  GR: ['el', 'Řecko', ['Athina', 'Thessaloniki', 'Patra'], ['εταιρεία μάρκετινγκ', 'αρχιτεκτονικό γραφείο', 'κατασκευαστική εταιρεία'], ['/contact', '/epikoinonia']],
  SE: ['sv', 'Švédsko', ['Stockholm', 'Göteborg', 'Malmö'], ['marknadsföringsbyrå', 'arkitektkontor', 'fastighetsutvecklare'], ['/kontakt', '/kontakta-oss', '/om-oss']],
  NO: ['no', 'Norsko', ['Oslo', 'Bergen', 'Trondheim'], ['markedsføringsbyrå', 'arkitektkontor', 'eiendomsutvikler'], ['/kontakt', '/kontakt-oss', '/om-oss']],
  DK: ['da', 'Dánsko', ['København', 'Aarhus', 'Odense'], ['marketingbureau', 'arkitektfirma', 'ejendomsudvikler'], ['/kontakt', '/kontakt-os', '/om-os']],
  FI: ['fi', 'Finsko', ['Helsinki', 'Espoo', 'Tampere'], ['markkinointitoimisto', 'arkkitehtitoimisto', 'kiinteistökehittäjä'], ['/yhteystiedot', '/ota-yhteytta', '/contact']],
  NL: ['nl', 'Nizozemsko', ['Amsterdam', 'Rotterdam', 'Utrecht'], ['marketingbureau', 'architectenbureau', 'projectontwikkelaar'], ['/contact', '/over-ons']],
  BE: ['nl', 'Belgie', ['Brussel', 'Antwerpen', 'Gent'], ['marketingbureau', 'architectenbureau', 'projectontwikkelaar'], ['/contact', '/over-ons', '/fr/contact']],
  LU: ['fr', 'Lucembursko', ['Luxembourg', 'Esch-sur-Alzette', 'Differdange'], ['agence marketing', "bureau d'architecture", 'promoteur immobilier'], ['/contact', '/kontakt']],
  IE: ['en', 'Irsko', ['Dublin', 'Cork', 'Galway'], ['marketing agency', 'architecture practice', 'property developer'], ['/contact', '/contact-us']],
  IT: ['it', 'Itálie', ['Roma', 'Milano', 'Torino'], ['agenzia di marketing', 'studio di architettura', 'sviluppatore immobiliare'], ['/contatti', '/contact', '/chi-siamo']],
  ES: ['es', 'Španělsko', ['Madrid', 'Barcelona', 'Valencia'], ['agencia de marketing', 'estudio de arquitectura', 'promotora inmobiliaria'], ['/contacto', '/contact', '/quienes-somos']],
  PT: ['pt', 'Portugalsko', ['Lisboa', 'Porto', 'Braga'], ['agência de marketing', 'atelier de arquitetura', 'promotor imobiliário'], ['/contactos', '/contacto', '/contact']],
  LT: ['lt', 'Litva', ['Vilnius', 'Kaunas', 'Klaipėda'], ['rinkodaros agentūra', 'architektų biuras', 'nekilnojamojo turto vystytojas'], ['/kontaktai', '/contact', '/apie-mus']],
  LV: ['lv', 'Lotyšsko', ['Rīga', 'Daugavpils', 'Liepāja'], ['mārketinga aģentūra', 'arhitektu birojs', 'nekustamā īpašuma attīstītājs'], ['/kontakti', '/contact', '/par-mums']],
  EE: ['et', 'Estonsko', ['Tallinn', 'Tartu', 'Narva'], ['turundusagentuur', 'arhitektuuribüroo', 'kinnisvaraarendaja'], ['/kontakt', '/contact', '/meist']],
};
