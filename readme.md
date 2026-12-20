# Blanket Run

Turn winter donations into deliveries. Volunteers see donated bundles, shelters post what they still need, and a volunteer claims a pickup and delivers it. Two people can never claim the same bundle, and if a shelter's need changes mid-route, the volunteer is warned and offered a better destination.

Built solo during the WeMakeDevs x AWS Winter Hacks (Dec 17 to 20, 2026).

- **Live app:** https://blanket-run-31jzpe.amplify.app
- **Demo video:** <YOUTUBE LINK>

All data in the live app is sample data for demonstration.

## Who it's for
Volunteer groups collecting winter clothing, and the shelters they supply. Today this runs on chat messages and spreadsheets, where two people show up for the same pickup, donations go to shelters that no longer need them, and nobody learns when a need changes.

## What it does
1. Donors add bundles (item, quantity, pickup point). Shelters post needs.
2. Each open bundle recommends a shelter and explains why, for example: "Idukki still needs 20 blankets. This bundle covers all of it, and 5 would be left over."
3. A volunteer claims the bundle for a destination. Nobody else can claim it.
4. If the shelter's need changes before delivery, the volunteer sees a warning and can keep going or redirect to another shelter that still needs the item.
5. On delivery the shelter's remaining need goes down, and the progress bar shows delivered, on the way and not yet covered.
6. Every bundle has a timeline: added, claimed, redirected, delivered.

## The hard parts
1. **Two volunteers, one bundle.** A claim is a DynamoDB conditional write on `status = OPEN`. If two people claim at once, exactly one succeeds and the other gets a 409 and a clear message.
2. **A shelter's need changes mid-route.** A claim stores the destination and the need at claim time. The server re-checks the destination on every claim and redirect (the shelter must still exist, need the same item and have quantity left), so a stale recommendation cannot create an invalid destination.

## Architecture
```mermaid
flowchart LR
  U[Browser] --> H[Amplify Hosting: React app]
  U --> G[API Gateway HTTP API]
  G --> L[Lambda, Python]
  L --> D[(DynamoDB)]
  L --> C[CloudWatch Logs]
```

| AWS service | What it does |
|---|---|
| Amplify Hosting | Serves the React frontend over HTTPS |
| API Gateway (HTTP API) | Public API with request throttling |
| Lambda (Python 3.13) | Business logic, validation, claim lock, delivery accounting |
| DynamoDB | Bundles and shelter needs, conditional writes |
| CloudWatch Logs | Structured JSON logs with a request ID per call |
| SAM / CloudFormation | The backend is infrastructure as code |

## Run it yourself
Prerequisites: AWS account, AWS CLI, SAM CLI, Node 20+.

```bash
# backend
sam deploy --guided --parameter-overrides AdminKey=<choose-a-long-random-key>

# frontend
cd frontend
echo "VITE_API_URL=<ApiUrl from the deploy output>" > .env
npm install
npm run dev
```
The admin page is at `/#admin` and needs the admin key. It edits or deletes records and resets the demo data.

## Safety and limits
Input is validated on the server (lengths, quantity range, item names normalized), the API is throttled, and admin actions need a secret key checked on the server. This is a demo, so volunteers and shelters are not signed in, and the database uses scans, which is fine at this size.

## Next steps
- Amazon Cognito sign-in with donor, volunteer, shelter and admin roles
- Shelter verification and a trust level for new accounts
- Delivery photos in S3 and shelter confirmation of received quantity
- Distance-aware matching and notifications (EventBridge and SNS)
- Query indexes in place of scans, a full pickup and in-transit state machine, Malayalam support and a PWA

## Credits
Built with React and Vite (MIT). Fonts: Bricolage Grotesque and Public Sans from Google Fonts (SIL Open Font License). Application code was written with help from Claude (Anthropic).

## AI tools used
Claude (Anthropic) for design discussion and code. I reviewed, tested and deployed everything.

## License
MIT