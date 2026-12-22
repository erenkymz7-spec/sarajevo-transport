# Sarajevo Transport

A mobile app prototype for public transport in Sarajevo. It shows **where trams, trolleybuses and buses should be** on a map according to the timetable, **how many minutes** until they reach a stop, and **how many stops** are left.

The app does not use real-time vehicle data. All positions and times are estimates calculated from the timetable (GTFS), so they do not show delays.

The app's interface is in Turkish. [Türkçe README](README.tr.md)

The project has two parts:

| Folder | What it does |
| --- | --- |
| `server/` | A small Node.js server. It reads the timetable (GTFS), estimates the position of every trip that should be running now, and calculates the remaining stops and arrival times. |
| `app/` | An Expo (React Native) mobile app, designed for iPhone first. It has a full-screen dark map with vehicles (trams are blue towards the centre and purple away from it, trolleybuses are orange, buses are green) and stops. Tap a stop to see upcoming departures, or tap a vehicle to see the stops ahead of it. |

## Features

- Map of estimated vehicle positions, updated every few seconds
- Arrival times and remaining stops
- Journey planner with transfers, based on the RAPTOR algorithm
- Demo wallet with tickets, travel cards and top-up codes

## Tech stack

- **App:** TypeScript, React Native, Expo, Expo Router, react-native-maps
- **Server:** JavaScript, Node.js (`node:http`), REST API
- **Data:** GTFS timetable
- **Tests:** Node.js built-in test runner

Claude was used as an AI assistant during development.

## Running it locally

You need [Node.js](https://nodejs.org) 20 or later and the **Expo Go** app on your phone (Play Store / App Store).

### 1. Start the server

```bash
cd server
npm install
npm start
```

The first start downloads the timetable file (about 9 MB). The server is ready when you see `API listening on http://localhost:8080`.

### 2. Start the app

In a new terminal:

```bash
cd app
npm install
npx expo start
```

To open the app in the iPhone simulator on a Mac, press **i** in the terminal (requires Xcode). On a real iPhone, scan the QR code with Expo Go. The phone and the computer must be on the **same Wi-Fi network**. The app looks for the server on port 8080 of the same computer.

If the server runs somewhere else, set its address like this:

```bash
EXPO_PUBLIC_API_URL=https://your-server.example.com npx expo start
```

## Server settings (environment variables)

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8080` | Server port |
| `GTFS_URL` | `sarajevo_gtfs.zip` on GitLab | Address of the timetable file |
| `GTFS_PATH` | none | Read the timetable from a local zip file or folder |
| `ESTIMATE_INTERVAL_MS` | `5000` | How often vehicle positions are recalculated, in ms |
| `VOUCHERS_PATH` | `server/data/demo-vouchers.json` | File that stores the demo top-up codes |

## Tickets and cards (DEMO)

The **🎫 Biletlerim** (My tickets) button on the map opens a demo wallet. It is not connected to the operator, KJKP GRAS: tickets and cards are not valid for travel, and no real payment is taken. The screens and tickets are marked "DEMO".

- **Top-up:** Use a code like the ones a shop would sell (`KS-XXXX-XXXX`, each code works once) or a bank card (fake payment; the card number is not stored).
- **Ticket:** A single ride costs 2.20 KM. The user enters the vehicle number shown inside the vehicle. The "🎫 Bilet" (Ticket) button on the vehicle panel fills in the line automatically. The ticket is shown for 60 minutes.
- **Student / 65+ card:** The user uploads a portrait photo and a document (student certificate or ID). The demo approves it automatically, and the card is valid for one year. Users with a valid card do not need a ticket.
- **Inspection screen:** Shows the ticket or card with a live clock, a moving stripe and a QR code.

The balance, tickets, cards and photos are stored only on the phone. Top-up codes are stored on the server. You can create codes from the command line while the server is running:

```bash
cd server
npm run kod -- 10      # one 10 KM code
npm run kod -- 20 3    # three 20 KM codes
```

The "Demo market" (Demo shop) box in the app does the same.

## How it works

1. **Timetable (GTFS):** Contains stop locations, the stop order and route shape of each line, and the stop times of every trip. A volunteer project generates it daily from Sarajevo Canton Ministry of Transport data (`gitlab.com/vekejsn/gtfs-generators`). The server reloads it once a day.
2. **Running trips:** Every few seconds, the server finds each trip that runs today, has left its first stop and has not reached its last one. Trips after midnight belong to the previous day's timetable.
3. **Estimated position:** Each trip is placed on its route between the two stops where it should be, in proportion to the time elapsed. The app moves the vehicle along the route from its previous estimate.
4. **Remaining stops:** Counts the stops between the vehicle's estimated position and the selected stop.
5. **Arrival time:** Calculated from the timetable.
6. **Nearest stop:** Calculated on the phone, without sending the user's location to the server. The journey planner is different: if the user picks their own location as the start or destination, its coordinates are sent to the server to calculate the route.

## Known limitations

- Positions and times are estimates. The app does not know if a vehicle is late or early, or if a trip is cancelled.
- Bus route lines are not drawn on the map. Buses appear only as vehicles.

## Tests

```bash
cd server
npm test
```
