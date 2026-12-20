export default function DemoNotice() {
  return (
    <section id="about" className="wrap about" aria-labelledby="about-h">
      <div className="about-inner">
        <h2 id="about-h">About this demo and its known limits</h2>
        <p>
          Blanket Run is a prototype built solo for the WeMakeDevs x AWS Winter Hacks. All
          data in it is sample data, and it is not a real donation drive. Here is what it
          does not do yet:
        </p>
        <ul>
          <li>
            There is no sign-in. Your name is whatever you type, so the app cannot tell two
            people with the same name apart.
          </li>
          <li>
            Deliveries are self-reported. There is no photo or shelter confirmation yet.
          </li>
          <li>Shelters are not verified, so anyone can post a need.</li>
          <li>
            If a bundle is larger than a shelter still needs, only the remaining amount is
            credited to the shelter. The surplus is not tracked.
          </li>
          <li>
            The server does not yet limit total deliveries heading to one shelter, so two
            volunteers acting at the same moment can over-supply it.
          </li>
          <li>Volunteers cannot release a claim themselves yet. An admin does it.</li>
          <li>Matching uses item name and quantity only. It does not consider distance.</li>
          <li>
            Input is checked and the API is rate-limited, but anyone can add entries, so
            some may look odd. Data may be reset at any time.
          </li>
        </ul>
        <p>
          Planned next: Amazon Cognito sign-in, shelter verification, delivery photos in S3,
          distance-aware matching and notifications.
        </p>
      </div>
    </section>
  );
}
