# Galaxy Alarm (GX Remote) voor Homey Pro

Onofficiële Homey-app voor een **Honeywell Galaxy Flex**-alarmcentrale met Ethernet-module.
Niet gemaakt of ondersteund door Honeywell/Resideo.

De app doet twee dingen:

| Functie | Hoe | Nodig |
|---|---|---|
| **In- en uitschakelen** (volledig / deels / nacht) | Zelfde protocol als de GX Remote Control-app, TCP-poort **10001** | Alleen een gebruikerscode |
| **Status automatisch in Homey** (armed / partially_armed / disarmed, alarm, zone- en gebeurtenismeldingen) | De centrale pusht **SIA**-meldingen naar Homey, TCP-poort **10002** | Eenmalig de **engineer-/installateurcode** om SIA aan te zetten |

> Zonder SIA weet Homey alleen wat Homey zélf heeft geschakeld. Zet je het alarm via de keypad of de
> GX-app aan/uit, dan ziet Homey dat pas nadat SIA is ingesteld (zie hieronder). Met SIA volgt Homey
> elke wijziging live — ook die via de keypad of de app.

---

## 1. App installeren op Homey Pro

1. Installeer **Node.js 18+** en de Homey CLI: `npm install -g homey`
2. Inloggen: `homey login`
3. In deze map: `homey app install` (of `homey app run` om live logs te zien tijdens testen)
4. In de Homey-app: **Apparaat toevoegen → Galaxy Alarm → Galaxy alarmcentrale**.
   Vul in:
   - **IP-adres** van de Ethernet-module (geef die een vast IP in je router)
   - **Remote-poort**: `10001`
   - **Gebruikerscode** (PIN) — dezelfde als in de GX Remote Control-app
   - **Gebruikersnummer**: meestal `1`

Daarna kun je het alarm al **in- en uitschakelen** vanuit Homey en flows.

---

## 2. Automatische status aanzetten (SIA)

Hiervoor ga je éénmalig het **engineer-/installateurmenu** van de centrale in. Je hebt de
engineer-code nodig. Werk rustig en wijzig niets anders.

### 2a. Instellingen in de centrale (menu 56)

Ga naar **menu 56 → `4` Ethernet → Alarm rapport** en vul in:

| Veld | Waarde |
|---|---|
| **Format** | `SIA` |
| SIA-niveau | `3` (bij de vraag 0–4) |
| **Primair IP** | het IP-adres van je **Homey Pro** |
| **Klant nr** | een willekeurig nummer, bv. `1234` (moet ingevuld zijn) |
| **Poort** | `10002` |
| **Protocol** | `TCP` |
| **Ontvanger** | `enkel` |
| **Encryptie / versleuteling** | **uit** |

Laat het submenu **"Alarm monitor"** leeg — dat is een aparte, ongebruikte bestemming.

> **Al een meldkamer (ARC) in gebruik?** Raak die niet aan. Gebruik een vrij rapportagekanaal
> (lege Primair IP + leeg Klant nr) voor Homey, zodat je bestaande doormelding intact blijft.

### 2b. Accountnummer koppelen in Homey

Open in Homey de apparaatinstellingen → **Statusmeldingen (SIA)** → **SIA-accountnummer**:
vul daar hetzelfde nummer in als bij "Klant nr" (bv. `1234`), **of laat het leeg** om elk account te
accepteren. De SIA-ontvanger in de app luistert automatisch op poort 10002.

### 2c. Engineer-modus netjes verlaten

Dit is belangrijk, anders blijft de centrale in installateurmodus staan:

1. Zorg dat de **behuizing van de centrale en de keypad dicht** zijn (een open sabotagecontact
   blokkeert het uitstappen).
2. Typ je **engineer-code** en druk daarna op **`esc`**.
3. De centrale draait een **sabotage-/luscheck** ("controle sabotages lussen") — **druk nu nergens op**,
   anders wordt het uitstappen afgebroken.
4. Is alles in orde, dan keert het display terug naar de normale banner. Klaar.
   Toont 'ie een open zone/sabotage, los die dan eerst op en herhaal.

### 2d. Testen

Schakel op de keypad in (of deels in) en weer uit. In Homey verandert de status binnen enkele
seconden mee, en bij "Laatste gebeurtenis" verschijnt de tekst van de centrale met de actuele tijd.

---

## 3. Flows

**Standaard Homey-kaarten** (via de ingebouwde `homealarm`-status):
- Actie: inschakelen / uitschakelen / deels inschakelen
- Conditie: *alarm is ingeschakeld*
- Trigger: *status veranderde* en *alarm gaat af*

**Extra kaarten van deze app:**
- Trigger: **Er is een melding van de centrale ontvangen** — tokens: SIA-code, omschrijving, tekst, zone, gebruiker
- Trigger: **Een zone ging open of dicht** — tokens: zone, open (ja/nee), zonenaam
- Conditie: **De centrale is bereikbaar** — test live of de centrale reageert (handig voor bewaking, bv. *"ALS centrale niet bereikbaar DAN melding"*)
- Actie: **Nachtstand inschakelen**

## Beheer

- **Knop "Verbinding testen"** — de app heeft een eigen **app-instellingenpagina** met een testknop. Open de app (Meer → Apps → Galaxy Alarm) en tik op het tandwiel/**Configureren**: daar test je met één klik of de centrale bereikbaar is.
- **In-app logboek** — op dezelfde pagina staat een logboek met de laatste ~50 gebeurtenissen (ontvangen meldingen, verzonden commando's, fouten), met een schakelaar **"Gebeurtenissen vastleggen"** (aan/uit) en knoppen **Ververs** en **Wissen**. Handig voor diagnose; los van het tijdlijn-log. Het logboek staat in het geheugen en wordt leeg na een herstart van de app.
- **Verbinding wordt getest bij opslaan** — wijzig je het IP-adres, de poort, de code of het gebruikersnummer in de apparaatinstellingen, dan test de app direct of de centrale bereikbaar is en weigert een foute wijziging met een melding.
- **Bereikbaarheid in flows** — met de conditie *"De centrale is bereikbaar"* kun je op elk moment (handmatig of gepland) controleren of de centrale reageert.

**Voorbeelden:**
- *Als* alarm wordt ingeschakeld → *dan* alle lampen uit en airco op eco.
- *Als* "alarm gaat af" → *dan* push-melding naar je telefoon + alle lampen aan.
- *Als* een melding binnenkomt met code `PA` (paniek) → *dan* …

## Tijdlijn-log

De app kan gebeurtenissen ook als leesbare regel in de **Homey-tijdlijn** (meldingenfeed) zetten,
bijvoorbeeld *"Alarm: UITGESCH. GEBR. (gebr. 001)"*. In de apparaatinstellingen → **Tijdlijn-log**:

- **Gebeurtenissen in de Homey-tijdlijn zetten** — aan/uit (standaard aan).
- **Ook zones en overige gebeurtenissen meenemen** — uit = alleen in-/uitschakelen en alarmen (standaard);
  aan = ook zone open/dicht en alle andere meldingen.

---

## 4. Probleemoplossing

| Probleem | Oorzaak / oplossing |
|---|---|
| Status verandert niet mee in Homey | SIA nog niet (goed) ingesteld, of **encryptie staat aan** op de centrale (zet uit). Controleer ook dat Primair IP = Homey-IP en Poort = 10002. |
| Meldingen komen binnen maar status blijft gelijk | SIA-accountnummer in Homey verschilt van "Klant nr" in de centrale. Maak ze gelijk of laat het Homey-veld leeg. |
| In-/uitschakelen werkt niet | Controleer IP, poort 10001, gebruikerscode en gebruikersnummer in de apparaatinstellingen. |
| Centrale blijft in "installateurmodus" | Engineer-code + `esc`, behuizing dicht, en tijdens de sabotagecheck niets indrukken (zie 2c). |
| Logregel "SIA parity error" | De centrale meldt versleuteld; zet encryptie uit (menu bij Alarm rapport). |

---

## 5. Let op

- Het remote-protocol (poort 10001) is niet officieel gedocumenteerd; het is overgenomen uit het
  open-source project [SIA2MQTT4HA](https://github.com/moqwerty/SIA2MQTT4HA) (MIT-licentie),
  getest op een Galaxy Flex 3-20 (firmware v3.54). Menu-indeling kan per model/firmware iets afwijken.
- Homey maakt per opdracht **kort** verbinding op poort 10001, zodat de GX Remote-app blijft werken.
  Gebruik ze niet op exact hetzelfde moment (de centrale accepteert één verbinding tegelijk).
- SIA (poort 10002) is een los push-kanaal en blokkeert de app níét.
- De gebruikerscode staat in de apparaatinstellingen op je Homey.
- Een eventueel verbindingswachtwoord van de Ethernet-module wordt nog niet ondersteund.

Zie `PROTOCOL.md` voor de technische details van het remote-protocol en `INSTALLATEUR.md` voor een
beknopte SIA-instelkaart.
