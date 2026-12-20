# Blanket Run

Turn winter donations into deliveries. Volunteers see donated bundles, shelters post what they need, and a volunteer claims a pickup. Two people can never claim the same bundle, and if a shelter's need changes mid-route, the volunteer is told and offered a better destination.

Built solo for the WeMakeDevs x AWS Winter Hacks.

- **Live app:** https://blanket-run-31jzpe.amplify.app
- **Demo video:** <YOUTUBE LINK>

All data in the live app is sample data for demonstration.

## Who it's for
Volunteer groups collecting winter clothing, and the shelters they supply. Today this runs on chat messages and spreadsheets, where two people show up for the same pickup and nobody learns when a shelter's need changes.

## How it works
1. Donors add bundles (item, quantity, pickup point). Shelters post needs.
2. Each open bundle shows the shelter that needs that item most. A volunteer claims it and picks a destination.
3. The volunteer delivers it and marks it done.

## The two hard parts
1. **Two volunteers, one bundle.** A claim is a DynamoDB conditional write (`status = OPEN`). If two people claim at once, exactly one succeeds and the other gets a 409 and a clear message.
2. **A shelter's need changes mid-route.** A claim stores the destination and the need at claim time. If the shelter changes or removes that need, the volunteer's card shows a warning and offers to keep going or redirect to another shelter that needs the same item.

## Architecture
```mermaid
flowchart LR
  U[Browser] --> H[Amplify Hosting: React app]
  U --> G[API Gateway HTTP API]
  G --> L[Lambda, Python]
  L --> D[(DynamoDB)]
```

| AWS service | What it does |
|---|---|
| Amplify Hosting | Serves the React frontend over HTTPS |
| API Gateway (HTTP API) | Public API with request throttling |
| Lambda (Python 3.13) | All business logic, validation and the claim lock |
| DynamoDB | Bundles and shelter needs, with conditional writes |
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
The admin page is at `/#admin` and needs the admin key.

## Safety and limits
Input is validated on the server (lengths, quantity range, item names are normalized), the API is throttled, and admin actions need a secret key. This is a demo, so volunteers and shelters are not signed in. In production: Amazon Cognito sign-in, admin approval for new shelters, and delivery photos in S3 as proof.

## AI tools used
Claude (Anthropic) helped with design discussion and code. I reviewed, tested and deployed everything.

## License
MIT