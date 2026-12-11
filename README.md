Personal Finance & NSE Investment Tracker (Template)

A local-first expense and NSE investment tracker that runs on your MacBook. No login, no cloud, no subscriptions — your data stays on your machine.

Features

Expense tracking — categories, accounts, budgets, monthly breakdown
NSE investment tracking — holdings, dividends, P&L, sector allocation
Live prices — Google Finance via your own Google Sheet (GOOGLEFINANCE)
EMI tracker — auto-payment matching from expense categories
Savings goals — track progress toward targets
Daily Google Sheets backup — automatic backup to your Google Sheet
iPhone Back Tap shortcut — double-tap iPhone back to add expenses
Stock research page — fundamental scorecard (P/E, D/E, ROE, ROCE, OPM, promoter holding, interest coverage, market cap)
Dark/Light theme
Quick Start

1. Clone & Install

git clone https://github.com/YOUR-USERNAME/finance-app.git
cd finance-app
npm install   # (no external deps needed — Node 18+ built-in fetch)
2. Start the App

npm start
Then open http://localhost:3000

3. Set Up Google Finance Prices (~3 minutes)

Open https://sheets.new → name it "Finance prices"
Extensions → Apps Script → paste apps-script/Code.gs → Save
Deploy → New deployment → Web app → Execute as: Me → Who has access: Anyone → Deploy
Copy the /exec link
In the app → ⚙ Google prices → paste link → Save & test
4. (Optional) iPhone Back Tap for Quick Expense Entry

Set up an iPhone Shortcut:

Double-tap iPhone back → asks for category, amount, description → POSTs to your Mac at http://<your-mac-ip>:3000/api/transaction
See the app for full Shortcut setup steps
File Structure

finance-app/
├── server.js              # Node.js server (no npm install needed — Node 18+)
├── public/
│   ├── index.html         # Tracker UI
│   ├── research.html      # Stock research & fundamental scorecard
│   └── bridge.js          # Live price sync + Google prices setup
├── apps-script/
│   └── Code.gs            # Google Apps Script (deploy as Web app)
├── config.json            # Create this — add your Google Apps Script URL + token
├── data/
│   └── .gitkeep           # Empty — add your state.json here
├── package.json
├── start.command          # Double-click to start (Mac)
├── stop.command           # Double-click to stop
└── test/                  # Mock-based tests (no internet needed)
First-Time Setup

Copy config.json example (create your own):

{
  "chartSource": "yahoo",
  "fallbackToYahoo": false,
  "googleScriptUrl": "https://script.google.com/macros/s/.../exec",
  "googleScriptToken": "your-random-token-here",
  "googlePageFallback": false,
  "symbols": {
    "GOLD": "@gold22",
    "NAVI": "-"
  }
}
Add your data (optional): place your state.json in data/

Start: npm start

Test

npm test   # Runs against mock servers — no internet needed
Security

config.json contains your Google Apps Script token — never commit it
Data stays on your Mac — no external accounts required
Only use HOST=0.0.0.0 on trusted Wi-Fi networks
License

UNLICENSED — private use. Feel free to fork and modify.
