import { REPO_URL, pageMetadata } from "@/lib/site"
import { Clause, ContactClause, LegalPage, TextLink, legalPage } from "../document"

const PATH = "/legal/terms/"

export const metadata = pageMetadata({
  title: legalPage(PATH).title,
  description:
    "The terms for using NetDash Toolkit: free, no warranty, results can be wrong, and only for systems you are allowed to test.",
  path: PATH,
})

export default function TermsPage() {
  return (
    <LegalPage
      path={PATH}
      lead="In short: NetDash Toolkit is free, it comes with no warranty, its results can be wrong, and you may only test systems you are allowed to test."
    >
      <Clause title="What this is">
        <p>
          NetDash Toolkit is a free, independent student project. Sunny Patel makes and maintains it
          as an individual. It is not a company and it sells nothing. On these pages, &ldquo;the
          project&rdquo; means NetDash Toolkit and the person who makes it.
        </p>
        <p>
          These terms cover the website, its docs and the desktop app. By using them you agree to
          these terms and to the <TextLink href="/legal/acceptable-use/">acceptable use</TextLink>{" "}
          rules. If you do not agree, do not use them. If you are not yet an adult where you live,
          go through these pages with a parent or guardian.
        </p>
        <p>
          The source code is under the{" "}
          <TextLink href={`${REPO_URL}/blob/main/LICENSE`}>MIT License</TextLink>, which decides how
          you may copy and change it. These terms do not narrow that licence.
        </p>
      </Clause>

      <Clause title="Results can be wrong" id="results">
        <p>
          A result can be wrong, incomplete or out of date. Much of the data comes from other
          services, some of it is refreshed once a week or less often, and locations and scores are
          estimates. A clean result does not prove that something is safe, and a listing does not
          prove that anyone did wrong.
        </p>
        <p>
          Check anything that matters against its source before you act on it, for example before
          you change a live network, block an address, report someone or rely on a number in a
          design. Nothing here is professional engineering, security or legal advice.
        </p>
      </Clause>

      <Clause title="Only test what you are allowed to test">
        <p>
          Some tools send traffic to the system you name. Use them only on systems you own, run or
          have permission to test. The{" "}
          <TextLink href="/legal/acceptable-use/">acceptable use</TextLink> page explains which
          tools these are. You are responsible for the tests you start and for what you do with the
          results.
        </p>
      </Clause>

      <Clause title="Accounts">
        <p>
          Every tool works without an account. If you make one, you must be 13 or older, or older
          where the law of the place you live sets a higher age. Keep your password to yourself, and
          keep your own copy of any project you cannot afford to lose: Projects has an export for
          that. An account used to break these terms or to harm the service can be closed.
        </p>
      </Clause>

      <Clause title="Other services and names">
        <p>
          Many tools ask outside services directly from your browser. Those services have their own
          terms, and some allow only non-commercial use. They are listed under{" "}
          <TextLink href="/legal/credits/">credits</TextLink>. When you use a tool that relies on
          one, its terms apply to you too.
        </p>
        <p>
          Product and company names belong to their owners. They appear only to say which product or
          service is meant. None of those owners runs, sponsors or endorses this project.
        </p>
      </Clause>

      <Clause title="No warranty" id="warranty">
        <p>
          To the extent the law allows, the project is provided as is and as available, without
          warranties or conditions of any kind, stated or implied. That includes any warranty or
          condition of quality, accuracy, fitness for a purpose or non-infringement. Tools can
          change, break or disappear at any time, and there is no promise of support.
        </p>
      </Clause>

      <Clause title="Liability" id="liability">
        <p>
          To the extent the law allows, the project is not liable for loss or damage that comes from
          using it, from not being able to use it, or from relying on a result. That covers lost
          data, lost income, outages and indirect loss, whether the claim is in contract, negligence
          or anything else.
        </p>
        <p>
          Nothing here takes away a right that the law does not let you give up, including under
          consumer protection law, or limits liability that the law does not allow to be limited.
        </p>
      </Clause>

      <Clause title="Changes to these pages">
        <p>
          These pages can change. The version and date at the top change with them, and every
          earlier version stays in the{" "}
          <TextLink href={`${REPO_URL}/commits/main/app/(shell)/legal`}>
            public history on GitHub
          </TextLink>
          . A new version applies from its date to what you do after it.
        </p>
      </Clause>

      <Clause title="Governing law">
        <p>
          The laws of Ontario and the federal laws of Canada that apply there govern these terms,
          and the courts of Ontario can hear a dispute about them. If you use the project as a
          consumer, you keep the protections of the place where you live that cannot be waived, and
          any right to go to court there. If one part of these terms cannot be enforced, the rest
          still applies.
        </p>
      </Clause>

      <ContactClause />
    </LegalPage>
  )
}
