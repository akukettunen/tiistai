// All guidance text for the Projects side, in one place so the wording stays
// consistent and matches the real rules. Screens only render it.

import type { Tone } from "./project-colors";
import type { TicketStatus } from "./projects";

export type GuideThing = "project" | "milestone" | "feature" | "idea" | "ticket";

/** hint: one line beside a create input. good: shown above an empty description. */
export const GUIDE: Record<GuideThing, { name: string; what: string; hint: string; good: string }> = {
  project: {
    name: "Projekti",
    what: "Yksi tuote tai sovellus. Sen alla ovat milestonet, featuret ja tiketit.",
    hint: "Yksi tuote tai sovellus. Avain (2–5 kirjainta) tulee jokaisen tiketin eteen, esim. TII-42, eikä sitä voi muuttaa.",
    good: "Kerro yhdellä lauseella, mikä tuote on ja kenelle.",
  },
  milestone: {
    name: "Milestone",
    what: "Julkaisu tai välitavoite, jolla on tavoitepäivä. Siihen kootaan featuret, jotka lähtevät yhdessä ulos.",
    hint: "Julkaisu, jonka voisit oikeasti julkaista. Nimeä versiolla tai tavoitteella (v0.3, Launch) ja anna tavoitepäivä.",
    good: "Kerro, mitä tämä julkaisu saa aikaan. Pidä must-featureita vain kourallinen: kaikki, mitä ilman voi julkaista, on nice.",
  },
  feature: {
    name: "Feature",
    what: "Pala tuotetta, jonka käyttäjä huomaa. Liian iso yhdeksi tiketiksi, joten se kokoaa tiketit, joilla se rakennetaan.",
    hint: "Pala tuotetta, jonka käyttäjä huomaa. Isompi kuin päivän työ, ja pilkotaan tiketeiksi.",
    good: "Kerro kolme asiaa: mikä ongelma ratkeaa, milloin tämä on valmis ja mitä jätetään pois. Pilko tiketeiksi ennen kuin työ alkaa.",
  },
  idea: {
    name: "Idea",
    what: "Feature, jota ei ole vielä mietitty tarkemmin. Talteen, ettei unohdu.",
    hint: "Pelkkä otsikko riittää. Muotoile myöhemmin.",
    good: "Kirjaa ajatus muutamalla sanalla. Kun idea kypsyy, kuvaa ongelma ja siirrä se Myöhemmin-osioon tai milestoneen.",
  },
  ticket: {
    name: "Tiketti",
    what: "Yksi koodaustyö, päivä tai alle. Kuuluu yleensä featureen ja saa milestonensa sen kautta.",
    hint: 'Yksi koodaustyö, päivä tai alle. Aloita verbillä: "Lisää tagisuodatin tikettilistaan".',
    good: "Kerro, milloin tämä on valmis. Bugista: mitä tapahtui, mitä piti tapahtua ja miten sen saa toistettua. Merkitse alue. Tiketin sisäiset vaiheet sopivat tehtävälistaan. Jos työ tai yksi tehtävä on päivää isompi, pilko se omaksi tiketiksi tai tee siitä feature.",
  },
};

export const STATUS_MEANING: Record<TicketStatus, string> = {
  triage: "Saapuneet, ei vielä päätetty tehdäänkö tai milloin.",
  backlog: "Hyväksytty, ei aikataulutettu.",
  todo: "Seuraavaksi vuorossa.",
  in_progress: "Työn alla juuri nyt.",
  in_review: "Koodi kirjoitettu, odottaa katselmointia, testausta tai mergeä.",
  done: "Mergetty ja toimii.",
  cancelled: "Ei tehdä.",
};

/** Shown beside the fields of the new-ticket dialog. */
export const TICKET_DIALOG_GUIDE: { title: string; examples: { good: string; bad: string }[]; notes: string } = {
  title: "Hyvä otsikko kertoo muutoksen ja alkaa verbillä. Sen pitää aueta ilman kuvausta vielä kuukauden päästä.",
  examples: [
    { good: "Lisää tagisuodatin tikettilistaan", bad: "Tagit" },
    { good: "Korjaa: logo ei tallennu Safarissa", bad: "Logo-bugi" },
  ],
  notes:
    "Hyvät muistiinpanot kertovat, milloin tämä on valmis. Lisää se, mitä et halua selvittää uudelleen: tiedosto, rajaus, linkki. Bugista: mitä tapahtui, mitä piti tapahtua ja miten sen saa toistettua.",
};

export type GuidePage = "overview" | "plan" | "tickets" | "quickAdd";

export const PAGE_GUIDE: Record<
  GuidePage,
  { title: string; body: string[]; legend: { tone: Tone; label: string }[] }
> = {
  overview: {
    title: "Mitä projektit ovat?",
    body: [
      "Projekti on yksi tuote tai sovellus.",
      "Sen sisällä työ jäsentyy kolmelle tasolle: Milestone (julkaisu ja tavoitepäivä) → Feature (pala tuotetta) → Tiketti (yksi koodaustyö).",
      "Vaihe kertoo, missä tuote on: Idea, Rakenteilla, Live tai Tauolla. Se vaikuttaa vain siihen, mikä välilehti aukeaa ensin, ja Tauolla-projektin tiketit eivät näy Etusivulla.",
      "Rivillä näkyy seuraava milestone, sen must-tikettien eteneminen sekä avoimet bugit ja triagessa odottavat tiketit.",
    ],
    legend: [
      { tone: "grey", label: "Idea" },
      { tone: "violet", label: "Rakenteilla" },
      { tone: "green", label: "Live, valmis" },
      { tone: "amber", label: "Tauolla, vaatii huomiota" },
      { tone: "red", label: "Myöhässä, bugit" },
    ],
  },
  plan: {
    title: "Näin suunnitelma toimii",
    body: [
      "Milestone on julkaisu, jolla on tavoitepäivä. Feature on pala tuotetta, jonka käyttäjä huomaa. Tiketti on yksi koodaustyö, päivä tai alle.",
      "Tiketti kuuluu featureen ja saa milestonensa featuren kautta. Irtotiketit ovat bugeja ja pikkutöitä, jotka on liitetty milestoneen ilman featurea.",
      "Must on pakko saada julkaisuun, nice lähtee mukaan jos ehtii. Eteneminen lasketaan tiketeistä.",
      "Myöhemmin-osiossa ovat featuret, joilla ei ole vielä milestonea. Ideat ovat ajatuksia, joita ei ole vielä muotoiltu.",
      "Suunnittele näin: raahaa feature milestoneen, avaa se ja pilko tiketeiksi.",
    ],
    legend: [
      { tone: "grey", label: "Ei aloitettu" },
      { tone: "blue", label: "Valmis aloitettavaksi" },
      { tone: "violet", label: "Työn alla" },
      { tone: "teal", label: "Katselmoinnissa" },
      { tone: "green", label: "Valmis" },
      { tone: "amber", label: "Vaatii huomiota" },
      { tone: "red", label: "Myöhässä, bugi" },
    ],
  },
  tickets: {
    title: "Mitä sarakkeet tarkoittavat?",
    body: [
      "Tiketti kulkee vasemmalta oikealle. Uusi tiketti ilman featurea päätyy Triageen, josta päätät sen kohtalon.",
      "Alue kertoo, mihin tuotteen osaan tiketti koskee (esim. Frontend, MCP). Tagit ovat vapaita merkintöjä.",
      "Kun suunnittelet tiketin päivälle tai viikolle, se näkyy myös Etusivulla.",
    ],
    legend: [
      { tone: "amber", label: "Triage" },
      { tone: "grey", label: "Backlog" },
      { tone: "blue", label: "Todo" },
      { tone: "violet", label: "Työn alla" },
      { tone: "teal", label: "Katselmoinnissa" },
      { tone: "green", label: "Valmis" },
    ],
  },
  quickAdd: {
    title: "Pikalisäys projektiin",
    body: ["Tiketti luodaan projektin Triage-sarakkeeseen. Alue, feature ja muut tiedot lisätään siellä."],
    legend: [],
  },
};
