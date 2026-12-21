# SIA-instelkaart — Galaxy Flex → Homey

Beknopte, geverifieerde procedure om de centrale status naar Homey te laten pushen.
(Getest op een Galaxy Flex; menu-indeling kan per firmware iets afwijken.)

## Doel
Een **extra** doormelding via de Ethernet-module naar Homey, naast een eventueel bestaande meldkamer.
De bestaande doormelding blijft ongewijzigd.

## Netwerk (voorbeeld uit deze installatie)
- Ethernet-module van de centrale: `192.168.178.200`
- Homey Pro (ontvanger): `192.168.178.40`

## Instellen — engineer-menu
**Menu 56 → `4` Ethernet → Alarm rapport:**

| Veld | Waarde |
|---|---|
| Format | `SIA` |
| SIA-niveau (0–4) | `3` |
| Primair IP | `192.168.178.40` (IP van de Homey) |
| Secundair IP | leeg |
| Klant nr | `1234` (vrij te kiezen, moet ingevuld zijn) |
| Poort | `10002` |
| Protocol | `TCP` |
| Ontvanger | `enkel` |
| Encryptie / versleuteling | **uit** |

Laat het submenu **"Alarm monitor"** leeg (aparte, ongebruikte bestemming).

> Is er al een meldkamer (ARC) actief? Gebruik een **vrij** kanaal (lege Primair IP + leeg Klant nr)
> en raak de bestaande instelling niet aan.

## In Homey
Apparaatinstellingen → Statusmeldingen (SIA) → **SIA-accountnummer** = `1234`
(of leeg laten om elk account te accepteren).

## Engineer-modus verlaten
1. Behuizing van centrale en keypad dicht (sabotagecontact).
2. **Engineer-code** typen, dan **`esc`**.
3. Tijdens de sabotage-/luscheck **niets indrukken**; daarna keert het display terug naar normaal.

## Testen
In-/uitschakelen op de keypad → status en "Laatste gebeurtenis" volgen binnen enkele seconden in Homey.
