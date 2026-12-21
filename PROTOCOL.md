# GX Remote (MTech/MDX) protocol — bevindingen

Afgeleid uit het open-source project SIA2MQTT4HA en uit de GX Remote Control Android-app
(com.honeywell.galaxyapp 4.5.0, libBackendFirmware.so, klasse `MTcomms`). Getest op een
Galaxy Flex, Ethernet-module op TCP-poort 10001.

## Verbinding en versleuteling (werkt)
1. SendPres: func 0x05, data `18 00 07`.
2. Sleuteluitwisseling: client stuurt RSA-1024 publieke sleutel (exponent 3, little-endian),
   func 0x08. Centrale antwoordt met RSA-versleutelde AES-128-sleutel (bytes 20..36 van de
   ontsleutelde, omgekeerde plaintext). Daarna alles AES-128-ECB in blokken van 16 bytes.
3. Elk pakket: `[addr=0x00][func][XOR-data][checksum]`. XOR-sleutel `b5 37 12 d6 e4 77 86 93`.
   Checksum: start 0xAA, per byte optellen met end-around carry.
4. Inloggen: func 0x06 met UserPin (0xBE 00 01), PinLength (0xBE 00 02), UserIndex (0xBE 00 03),
   ConnectionPassword leeg (0xBE 00 04).

## In- en uitschakelen (werkt, bevestigd op centrale)
- Volledig inschakelen: func 0x06, data `02 BF 00 00 <groep> 01`
- Deels inschakelen:    func 0x06, data `02 BF 00 00 <groep> 02`
- Nachtstand:           func 0x06, data `02 BF 00 00 <groep> 03`
- Uitschakelen:         func 0x06, data `01 C0 00 00 <groep>`
- Bevestiging komt terug als func 0x85 of 0x86.

## Status uitlezen (nog niet opgelost)
Betekenis van de statuswaarde per groep (uit `GalaxyHomepageActivity.x0`):
`0`=uit, `1`=aan het inschakelen, `2`=suspend, `3`=volledig aan, `4`=aan het uitschakelen,
`8`/`11`=deels aan, `9`=deels aan het inschakelen, `16`=alarm actief, `32`=systeem reset, `64`=PA reset.
Code `7` = nog onbekend/aan het pollen.

Mechanisme in de app (`MTcomms`):
- Poll: func 0x01, data `33`. Antwoord func 0x92, 3 bytes. Byte[0] = aantal wachtende wijzigingen
  (0 = niets nieuws). Bij een wijziging loopt deze op (gemeten: 0 -> 1 -> 3).
- Groepsstatus staat in de app op offset `this+0x21d`, 1 byte per groep, gevuld door
  `SetGroupStatus(groep, waarde)`.
- `getStatusNative(1)` + een lus van `ReadGroupStatusNative(groep)` haalt de status na het inloggen.
- De detail-/statussnapshot loopt via een aparte "debug"-laag:
  `FormDebugPacket` bouwt 4-byte records (bijv. `01 FF FF FF`, `01 04 00 01`, `01 01 01 02`,
  `01 04 01 02`), `SetDebugData` buffert ze op `this+0x2630` (lengte op `this+0x2604`),
  `WaitDebug`/`RxDebug` verzenden en `HandleDebugReply` ontleedt het antwoord en vult de
  groepsstatus + outputstatus.

Live gemeten:
- func 0x05 met `29 00 00` (reqGroupsInfo) en `C3 00 00` (getGroupStatus_Faults_Alarms):
  lege bevestiging (func 0x85, 0 bytes).
- func 0x07 met `01 FF FF FF` en `01 04 00 01`: antwoord func 0xF2, maar leeg.
  => func 0x07 is het debug-/statuskanaal (reply 0xF2); de exacte query-bytes kloppen nog niet.
- Schermtekst (func 0x83) blijft "SENTINEL ALARM hh:mm" en verraadt de stand niet.

### Debug-sessie is een state-machine in 5 fasen
`FormDebugPacket` kiest via `this+0x3d84` (fase 1..5) een van 5 records (4 bytes elk), sprongtabel
op `.rodata 0x1f2b4` (offsets 0x74,0x10,0x34,0xb0,0x134 vanaf 0x3bde0):
- fase 1: `01 FF FF FF` (alles)
- fase 2: `01 <idx> <idx> 01`
- fase 3: `01 04 <const> 01`
- fase 4: `01 01 01 02`
- fase 5: `01 04 01 02`
`HandleDebugReply` leest de statusbyte uit het antwoord en roept `SetGroupStatus` aan (checkt fase
1 en 5; vergelijkt byte met o.a. 8 = part set).

### Waarom losse verzending niet werkt (live bevestigd)
- func 0x07 met elk record → **leeg** func 0xF2. 0xF2 is dus enkel een ack.
- func 0x05 met `29..`/`C3..` → leeg func 0x85.
De debug-records worden NIET als los bericht beantwoord. `SetDebugData` buffert ze op `this+0x2630`
en de poll-/TxNext-machinerie (`WaitDebug`/`RxDebug`/`TxNext`) verweeft ze met de gewone
poll-stroom; het antwoord komt getagd terug en gaat door `HandleDebugReply`.

### Openstaand werk
De volledige MTcomms poll-state-machine naspelen (StartComms/runFunc → TxNext/RxNext →
WaitPoll/WaitDebug), inclusief fase-overgangen en het buffer-op-0x2630-mechanisme. Dat is in de
praktijk de debug-laag van de app herimplementeren. Alternatief en betrouwbaar: statusmeldingen
via SIA (zie INSTALLATEUR.md).

## Status-readback: diepe RE-conclusie (21 dec 2026)

Volledige keten in libBackendFirmware.so (MTcomms):
- `getStatusNative(grp)` → `initDebugData()` (reset buffers 0x2608/0x2630, counters 0x2600/0x2604/0x3d84/0x3d88) + `initGroupData()` + zet fase op `this+0x3d84`.
- Poll-lus: `FormDebugPacket()` bouwt per fase (0x3d84 = 1..5) een record:
  fase1 `01 FF FF FF`; fase2-5 output/status-varianten (decode_output/isLineZeroOutput).
  → `SetDebugData()` buffert in `this+0x2630` (len `this+0x2604`).
- `RxDebug()` verstuurt de debug-aanvraag met **func 0x05** (TxPacket, w1=5):
  payload = `[4-byte header: tellers this+0x25f8 (×3) en this+0x25fc][debug-buffer]`.
- `WaitDebug()` leest het antwoord: **func 0x85** met byte[1] = recordtype;
  type 5 → `HandleDebugReply()` → per groep `SetGroupStatus(grp, waarde)`;
  type 4 → `updateOutputStatus()`. (0xf2 op func 0x07 is slechts een lege ack.)
- Statuswaarden (GalaxyHomepageActivity.x0): 0=uit,1=inschakelen,2=suspend,3=volledig in,
  4=uitschakelen,7=onbekend/pollend,8/11=deels in,9=deels inschakelen,16=alarm,32=systeemreset,64=PA-reset.

Live getest tegen de echte centrale (ingelogd, poll-lus actief):
- func 0x05 met `01 FF FF FF`, `00000000 01FFFFFF`, `29 00 00`, fase2/4/5-varianten → **GEEN antwoord**.
- func 0x07 `01 FF FF FF` → func 0xf2 **leeg**.
- poll func 0x01 `33` → func 0x92 `00 00 00` (geen wijzigingen).

Conclusie: de status komt alleen los wanneer de volledige MTcomms-toestandsmachine met de
exacte interne tellers (0x25f8/0x25fc) en fase-opvolging meeloopt; losse of getrouw-nagebouwde
losse aanvragen leveren een leeg antwoord. Volledige port is onpraktisch/onzeker. 
Betrouwbare route voor status = SIA-push (zie INSTALLATEUR.md), reeds gebouwd in SiaServer.js.

MITM-capture van de app's echte bytes faalt: de app verbreekt de TCP-verbinding met het
tussenstation binnen ms zonder data te sturen (beslissing in native code; connectTCPIP/
connectByHostName zijn kaal socket()+connect() zonder opties). node/python mogen door de
firewall (beheerde Mac), telefoon bereikt de laptop (HTTP-test OK), maar de app weigert de proxy.

## Beslissende bevinding: volgnummers / stateful poll (21 dec 2026, avond)

Vollere handshake live getest (na gewone login):
- `SendGetPanelID` func 0x05 `18 18 07` → GEEN antwoord.
- `AuthenticateMobileClient_PanelType` func 0x06 `01 BE 00 00 45` → func 0x86 ack (GEACCEPTEERD).
- `FetchNoofOutputs` func 0x05 `C4 00 00` → GEEN antwoord.
- `reqGroupsInfo` func 0x05 `29 00 00` → GEEN antwoord.
- Doorlopende status-lus (poll 0x01 + 0x05 01FFFFFF/BF/C0): GEEN antwoord; zelfs de poll zweeg
  nadat een los 0x05 was verstuurd.

Patroon: de centrale beantwoordt func 0x06-commando's (arm/disarm, auth) wél, maar negeert
func 0x05-aanvragen tenzij ze exact in de verwachte volgorde/staat komen. Het RxDebug-pakket
heeft een 4-byte header uit tellers this+0x25f8/0x25fc = volgnummers die de lopende MDXComms-lus
bijhoudt en die de centrale valideert. Een los of los-gelust pakket loopt uit de pas en wordt
genegeerd (de centrale desynct en zwijgt daarna).

CONCLUSIE: automatische status vereist een getrouwe herbouw van de volledige native MDXComms/
Communicate-toestandsmachine (~40 toestanden) MET de interne volgnummers. Losse of benaderende
replicatie werkt niet; de centrale valideert de sessiestaat. Dit is onpraktisch/onzeker remote.
Arm/disarm (func 0x06) blijft wel betrouwbaar werken.

## Doorbraak + grens status-readback (21 dec 2026, optie A)

Correcte debug-header gevonden (RxDebug + initDebugData):
- header = `[0x25f8][0x3094>>8][0x3094&0xff][0x25fc]`. Na initDebugData: 0x25f8=0xfa (const),
  0x3094=1000=0x03E8, 0x25fc topnibble→0x10. **Eerste debug-pakket = `fa 03 e8 10` + record `01 ff ff ff`.**
- Eerdere probes stuurden een header van NULLEN (of geen) → daarom altijd leeg. Met `fa 03 e8 10`
  antwoordt de centrale WEL: func **0x85** (maar leeg) op elke 2e aanvraag (ack-ping-pong).
- 0x3094 blijft 0x03E8 tijdens de fases; 0x25fc-topnibble +0x10 per ronde (0x10..0xe0, 0/f0 vermeden).

HandleReply (0x3bf54) dispatcht op 0x93/0x94/0x86/0x85/0x84/0x88/0x82/0x83/0x81/0xff — NIET 0x92.
SetGroupStatus wordt gezet vanuit **HandleDebugReply (0x85)**; waarde uit antwoord-bits
(bit0 & !bit3 → 1 inschakelen; bit0 & bit3 → 9 deels inschakelen; elders 3 volledig in).
Reply-byte[1] = aantal statusrecords. Leeg 0x85 = geen records (vermoedelijk: alleen niet-uitgeschakelde
groepen worden gemeld; maar ook ingeschakeld bleef leeg → sessie niet volledig geprimed).

**Poll (func 0x01 `33` → func 0x92) = bruikbare EVENT-stroom.** Live gemeten bij in-/uitschakelen:
- rust: `00 00 00`; inschakelen: `01 00 00`; volledig in: `03 02 02` (byte0=3=full set!);
  uitschakel-events: `27 06 06`, `23 06 06`. In rust (steady state) weer `00 00 00`.
- Dus: byte0 volgt de statuswaarden bij WIJZIGING, maar de poll is een event-queue, geen snapshot.

GetPanelID (05 `181807`), FetchNoofOutputs (05 `c40000`), reqGroupsInfo (05 `290000`):
geen antwoord, ook niet ná PanelType-ack (0x06 `01be000045` → 0x86). Func 0x05 wordt alleen
beantwoord als de bytes exact met de lopende sessie-staat matchen.

CONCLUSIE optie A: wijziging-detectie via 0x92-poll werkt (bruikbaar voor Homey, met caveats:
Homey houdt poll-verbinding; geen koude-start-snapshot; uitschakelcodes nog te mappen). Een
gegarandeerde volledige snapshot vereist de volledige native MDXComms-port (onpraktisch/onzeker).
Betrouwbaar alternatief blijft SIA.
