import { describe, expect, it } from "vitest"
import {
  decodeWords,
  parseAuthResults,
  parseHeaders,
  parseMailDate,
  parseMailboxes,
  parseReceived,
  readMessage,
} from "@/lib/email-headers"
import { readFilters, readSignals, readVerdict } from "@/lib/email-verdict"
import { formatDelay } from "@/lib/mail-delay"
import { imitationOf, orgDomain } from "@/lib/mail-names"

const GMAIL = `Delivered-To: reader@gmail.com
Received: by 2002:a05:6a10:dead:b0:1:2:3 with SMTP id q13csp1234567pxb;
        Tue, 5 Mar 2024 02:15:09 -0800 (PST)
X-Received: by 2002:a17:902:e5c3:b0:1:2:3 with SMTP id u3-20020a17;
        Tue, 05 Mar 2024 02:15:08 -0800 (PST)
ARC-Seal: i=1; a=rsa-sha256; t=1709633708; cv=none; d=google.com; s=arc-20160816; b=abc
ARC-Authentication-Results: i=1; mx.google.com;
       dkim=pass header.i=@news.example-shop.com header.s=s1 header.b=AbCd;
       spf=pass (google.com: domain of bounce@em.example-shop.com designates 198.2.128.10 as permitted sender) smtp.mailfrom=bounce@em.example-shop.com;
       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=example-shop.com
Return-Path: <bounce@em.example-shop.com>
Received: from mail10.em.example-shop.com (mail10.em.example-shop.com. [198.2.128.10])
        by mx.google.com with ESMTPS id s1-20020a170902a50100b001da
        for <reader@gmail.com>
        (version=TLS1_3 cipher=TLS_AES_256_GCM_SHA384 bits=256/256);
        Tue, 05 Mar 2024 02:15:08 -0800 (PST)
Received-SPF: pass (google.com: domain of bounce@em.example-shop.com designates 198.2.128.10 as permitted sender) client-ip=198.2.128.10;
Authentication-Results: mx.google.com;
       dkim=pass header.i=@news.example-shop.com header.s=s1 header.b=AbCd;
       spf=pass (google.com: domain of bounce@em.example-shop.com designates 198.2.128.10 as permitted sender) smtp.mailfrom=bounce@em.example-shop.com;
       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=example-shop.com
Received: from app-7 (unknown [10.20.0.7])
\tby mail10.em.example-shop.com (Postfix) with ESMTP id 4TpqX12abc
\tfor <reader@gmail.com>; Tue,  5 Mar 2024 10:15:03 +0000 (UTC)
DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=news.example-shop.com;
\ts=s1; h=from:to:subject:date; bh=xyz; b=AbCd
From: =?UTF-8?Q?Example_Sh=C3=B6p?= <news@example-shop.com>
To: reader@gmail.com
Subject: =?utf-8?B?U3ByaW5n?= =?utf-8?B?IHNhbGU=?=
Date: Tue, 5 Mar 2024 10:15:02 +0000
Message-ID: <abc123@app-7.example-shop.com>
MIME-Version: 1.0

Received: not a header, this is the body
`

const PHISH = `Received: from AM0PR01MB1234.eurprd01.prod.exchangelabs.com
 (2603:10a6:208:1::12) by DB7PR01MB9999.eurprd01.prod.exchangelabs.com with
 HTTPS; Mon, 4 Mar 2024 08:00:20 +0000
Authentication-Results: spf=softfail (sender IP is 203.0.114.9)
 smtp.mailfrom=paypal.com; dkim=none (message not signed)
 header.d=none;dmarc=fail action=quarantine
 header.from=paypal.com;compauth=fail reason=000
Received-SPF: SoftFail (protection.outlook.com: domain of transitioning
 paypal.com discourages use of 203.0.114.9 as permitted sender)
Received: from vps1.cheap-host.example (203.0.114.9) by
 AM0EUR02FT012.mail.protection.outlook.com (10.13.54.12) with Microsoft SMTP
 Server id 15.20.7362.11; Mon, 4 Mar 2024 08:00:18 +0000
Authentication-Results: mx.google.com; dmarc=pass header.from=paypal.com
Received: from [192.168.1.5] (helo=laptop) by smtp.paypal.com with esmtpa (Exim 4.94)
 id 1rh3aB-0001; Mon, 4 Mar 2024 09:30:00 +0000
From: "service@paypal.com" <service@paypal.com>
Reply-To: help.desk@gmail.com
To: victim@contoso.com
Subject: Your account
Date: Mon, 4 Mar 2024 08:00:00 +0000
X-Forefront-Antispam-Report: CIP:203.0.114.9;CTRY:NL;LANG:en;SCL:9;SRV:;IPV:NLI;SFV:SPM;H:vps1;CAT:PHSH;SFS:(13230031);DIR:INB;
X-Microsoft-Antispam: BCL:0;
`

describe("header fields", () => {
  it("unfolds, stops at the body and keeps order", () => {
    const { fields, hasBody } = parseHeaders(GMAIL)
    expect(hasBody).toBe(true)
    expect(fields.filter((field) => field.name === "Received")).toHaveLength(3)
    expect(fields.at(-1)).toMatchObject({ name: "MIME-Version", value: "1.0" })
    expect(parseHeaders("Subject: one\r\n two\r\n\tthree\r\n").fields[0].value).toBe(
      "one two\tthree"
    )
  })

  it("joins continuation lines that lost their indent, and says how many", () => {
    const { fields, repaired } = parseHeaders(
      "Received: from a.example (a.example [192.0.2.1])\nby b.example with SMTP id 1;\nMon, 4 Mar 2024 08:00:20 +0000\nFrom: x@a.example"
    )
    expect(repaired).toBe(2)
    expect(fields).toHaveLength(2)
    expect(parseReceived(fields[0].value).by?.host).toBe("b.example")
  })

  it("reads past gaps until it has seen the sender", () => {
    expect(parseHeaders("Subject: x\n\nFrom: a@b.example\n\nbody: no").fields).toHaveLength(2)
  })

  it("skips the summary table gmail puts above the source", () => {
    const { fields } = parseHeaders(`Original Message\n\nMessage ID\t<x@y>\nFrom:\tA\n\n${GMAIL}`)
    expect(fields[0].name).toBe("Delivered-To")
    expect(fields.filter((field) => field.name === "From")).toHaveLength(1)
  })

  it("decodes encoded words, even with a letter split between two of them", () => {
    expect(decodeWords("=?utf-8?B?U3ByaW5n?= =?utf-8?B?IHNhbGU=?=")).toBe("Spring sale")
    expect(decodeWords("=?UTF-8?Q?caf=C3?=\n =?UTF-8?Q?=A9_bar?= open")).toBe("café bar open")
    expect(decodeWords("=?iso-8859-1?q?Andr=E9?= x")).toBe("André x")
    expect(decodeWords("=?iso-2022-jp?B?GyRCRnxLXBsoQg==?=")).toBe("日本")
    // each japanese word switches back to ascii, and joining two would leave a stray character
    expect(
      decodeWords("=?iso-2022-jp?B?GyRCRnxLXBsoQg==?=\n =?iso-2022-jp?B?GyRCRnxLXBsoQg==?=")
    ).toBe("日本日本")
    expect(decodeWords("=?no-such-charset?Q?abc?=")).toBe("=?no-such-charset?Q?abc?=")
  })

  it("parses addresses with quotes, commas, comments and groups", () => {
    expect(parseMailboxes(`"Doe, Jane" <jane@Example.com>, bob@example.net (Bob)`)).toEqual([
      { name: "Doe, Jane", address: "jane@Example.com", domain: "example.com" },
      { name: "Bob", address: "bob@example.net", domain: "example.net" },
    ])
    expect(parseMailboxes("<>")).toEqual([{ name: "", address: "", domain: null }])
    expect(parseMailboxes("undisclosed-recipients:;")).toEqual([])
    expect(parseMailboxes("team: a@x.example, b@x.example;")).toHaveLength(2)
    expect(
      parseMailboxes(`c@x.example, "The team": "Doe, Jane" <a@x.example>, b@x.example;`)
    ).toMatchObject([
      { name: "", address: "c@x.example" },
      { name: "Doe, Jane", address: "a@x.example" },
      { name: "", address: "b@x.example" },
    ])
    expect(parseMailboxes("Doe, Jane <jane@example.com>")).toEqual([
      { name: "Doe, Jane", address: "jane@example.com", domain: "example.com" },
    ])
  })

  it("reads the dates servers write", () => {
    const noon = Date.UTC(2024, 2, 5, 12, 0, 0)
    expect(parseMailDate("Tue, 05 Mar 2024 13:00:00 +0100 (CET)")?.time).toBe(noon)
    expect(parseMailDate("5 Mar 24 07:00 EST")?.time).toBe(noon)
    expect(parseMailDate("Tue Mar  5 12:00:00 2024")).toEqual({ time: noon, assumedUtc: true })
    expect(parseMailDate("Tue, 5 Mar 2024 12:00:00.123 -0000")?.time).toBe(noon)
    expect(parseMailDate("Tue, 5 Mar 2024 14:0:0 +0200")?.time).toBe(noon)
    expect(parseMailDate("Tue Mar  5 13:00:00 2024 +0100")).toEqual({
      time: noon,
      assumedUtc: false,
    })
    expect(parseMailDate("yesterday")).toBeNull()
  })
})

describe("received lines", () => {
  const cases: Array<[string, string, object]> = [
    [
      "postfix",
      `from mail.example.org (mail.example.org [198.51.100.7]) (using TLSv1.3 with cipher TLS_AES_256_GCM_SHA384 (256/256 bits) key-exchange X25519 server-signature RSA-PSS (2048 bits)) (No client certificate requested) by mx.example.net (Postfix) with ESMTPS id 4Tpq for <a@example.net>; Tue, 5 Mar 2024 12:00:00 +0000 (UTC)`,
      {
        from: { helo: "mail.example.org", reverse: "mail.example.org", ip: "198.51.100.7" },
        by: { host: "mx.example.net", software: "Postfix" },
        protocol: "ESMTPS",
        id: "4Tpq",
        recipient: "a@example.net",
        tls: { version: "TLS 1.3", cipher: "TLS_AES_256_GCM_SHA384" },
      },
    ],
    [
      "postfix, local submission",
      `by web1.example.org (Postfix, from userid 33) id 9A1; Tue, 5 Mar 2024 12:00:00 +0000`,
      {
        from: null,
        by: { host: "web1.example.org", software: "Postfix, from userid 33" },
        id: "9A1",
      },
    ],
    [
      "exim, address first",
      `from [203.0.113.5] (helo=laptop) by smtp.example.org with esmtpsa (TLS1.2) tls TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384 (Exim 4.96) (envelope-from <a@example.org>) id 1abc-0002 for b@example.net; Tue, 05 Mar 2024 12:00:00 +0000`,
      {
        from: { helo: "laptop", reverse: null, ip: "203.0.113.5" },
        by: { host: "smtp.example.org" },
        protocol: "esmtpsa",
        id: "1abc-0002",
        recipient: "b@example.net",
        tls: { version: "TLS 1.2", cipher: "TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384" },
      },
    ],
    [
      "exim, name first",
      `from host7.example.org ([198.51.100.7]:41234 helo=mail) by mx.example.net with esmtp (Exim 4.96) id 1; Tue, 05 Mar 2024 12:00:00 +0000`,
      { from: { helo: "mail", reverse: "host7.example.org", ip: "198.51.100.7" }, tls: null },
    ],
    [
      "sendmail",
      `from relay.example.org (relay.example.org [198.51.100.7]) by mx.example.net (8.15.2/8.15.2) with ESMTPS id 425C (version=TLSv1.2 cipher=ECDHE-RSA-AES256-GCM-SHA384 bits=256 verify=NOT) for <a@example.net>; Tue, 5 Mar 2024 12:00:00 GMT`,
      {
        from: { reverse: "relay.example.org", ip: "198.51.100.7" },
        by: { host: "mx.example.net", software: "8.15.2/8.15.2" },
        tls: { version: "TLS 1.2", cipher: "ECDHE-RSA-AES256-GCM-SHA384" },
      },
    ],
    [
      "exchange online",
      `from AM0PR01MB1.eurprd01.prod.exchangelabs.com (2603:10a6:208:1::12) by DB7PR01MB2.eurprd01.prod.exchangelabs.com (2603:10a6:10:5f::10) with Microsoft SMTP Server (version=TLS1_2, cipher=TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384) id 15.20.7362.24; Tue, 5 Mar 2024 12:00:00 +0000`,
      {
        from: { reverse: null, ip: "2603:10a6:208:1::12", scope: null },
        by: { host: "db7pr01mb2.eurprd01.prod.exchangelabs.com" },
        protocol: "Microsoft SMTP Server",
        id: "15.20.7362.24",
        tls: { version: "TLS 1.2" },
      },
    ],
    [
      "gmail",
      `from mail-sor-f41.google.com (mail-sor-f41.google.com. [209.85.220.41]) by mx.google.com with SMTPS id x1 for <a@gmail.com> (Google Transport Security); Tue, 05 Mar 2024 04:00:00 -0800 (PST)`,
      {
        from: { reverse: "mail-sor-f41.google.com", ip: "209.85.220.41" },
        by: { host: "mx.google.com" },
        tls: { version: null, cipher: null },
      },
    ],
    [
      "amazon ses",
      `from a8-31.smtp-out.amazonses.com (a8-31.smtp-out.amazonses.com [54.240.8.31]) by inbound-smtp.us-east-1.amazonaws.com with SMTP id abc for a@example.net; Tue, 05 Mar 2024 12:00:00 +0000 (UTC)`,
      {
        from: { ip: "54.240.8.31" },
        by: { host: "inbound-smtp.us-east-1.amazonaws.com" },
        recipient: "a@example.net",
      },
    ],
    [
      "proofpoint",
      `from pps.filterd (m0123456.ppops.net [127.0.0.1]) by mx0b-00123.pphosted.com (8.17.1.24/8.17.1.24) with ESMTP id 4251; Tue, 5 Mar 2024 12:00:00 GMT`,
      {
        from: {
          helo: "pps.filterd",
          reverse: "m0123456.ppops.net",
          ip: "127.0.0.1",
          scope: "loopback",
        },
        by: { host: "mx0b-00123.pphosted.com" },
      },
    ],
    [
      "qmail",
      `from unknown (HELO mail.example.org) (198.51.100.7) by mx.example.net with SMTP; 5 Mar 2024 12:00:00 -0000`,
      { from: { helo: "mail.example.org", reverse: null, ip: "198.51.100.7" }, protocol: "SMTP" },
    ],
    [
      "an ipv4 peer of a server that listens on ipv6",
      `from mail.example.org (mail.example.org [::ffff:198.51.100.7]) by mx.example.net with ESMTPS id 1; Tue, 5 Mar 2024 12:00:00 +0000`,
      { from: { ip: "198.51.100.7", scope: "documentation" } },
    ],
    [
      "a private peer written the same way",
      `from app (unknown [IPv6:::ffff:10.0.0.5]) by mx.example.net with ESMTP id 1; Tue, 5 Mar 2024 12:00:00 +0000`,
      { from: { ip: "10.0.0.5", scope: "private" } },
    ],
    [
      "fetchmail, address without parentheses",
      `from pop.example.org [198.51.100.7] by localhost with POP3 (fetchmail-6.3.9) for <a@localhost> (single-drop); Tue, 05 Mar 2024 12:00:00 +0000`,
      { from: { ip: "198.51.100.7" }, by: { host: "localhost" }, protocol: "POP3" },
    ],
  ]
  it.each(cases)("%s", (_, line, expected) => {
    expect(parseReceived(line)).toMatchObject(expected)
    expect(parseReceived(line).date?.time).toBe(Date.UTC(2024, 2, 5, 12, 0, 0))
  })
})

describe("authentication results", () => {
  it("reads the server, comments, reasons and properties", () => {
    expect(
      parseAuthResults(
        `mx.example.net 1; dkim=fail (body hash did not verify) reason="bad; hash" header.d=a.example; spf=none`
      )
    ).toEqual({
      server: "mx.example.net",
      instance: null,
      results: [
        {
          method: "dkim",
          result: "fail",
          comment: "body hash did not verify",
          reason: "bad; hash",
          props: { "header.d": "a.example" },
        },
        { method: "spf", result: "none", comment: null, reason: null, props: {} },
      ],
    })
    expect(parseAuthResults("mx.example.net; none").results).toEqual([])
    expect(parseAuthResults("i=2; mx.example.net; arc=pass")).toMatchObject({
      server: "mx.example.net",
      instance: 2,
    })
  })
})

describe("a delivered newsletter", () => {
  const report = readMessage(GMAIL)!

  it("orders hops oldest first with delays and finds the handoff", () => {
    const { hops, handoff, total } = report.route
    expect(hops.map((hop) => hop.delay)).toEqual([null, 5000, 1000])
    expect(hops.map((hop) => hop.trust)).toEqual(["fits", "yours", "yours"])
    expect(handoff).toBe(1)
    expect(total).toBe(6000)
    expect(report.route.origin).toMatchObject({ ip: "198.2.128.10", hop: 1 })
    expect(report.route.origin?.why).toContain("only show private addresses")
  })

  it("trusts what the receiver wrote and confirms the domain", () => {
    expect(report.auth.reports.every((item) => item.trusted)).toBe(true)
    expect(report.auth.spf).toMatchObject({ result: "pass", aligned: true })
    expect(report.auth.dkim).toHaveLength(1)
    expect(report.auth.dkim[0]).toMatchObject({ domain: "news.example-shop.com", aligned: true })
    expect(report.auth.policy).toBe("reject")
    const verdict = readVerdict(report)
    expect(verdict.state).toBe("confirmed")
    expect(verdict.sentence).toBe(
      "The sender checks out as example-shop.com: SPF, DKIM and DMARC passed for it."
    )
    expect(`${verdict.sentence} ${verdict.note}`).not.toMatch(/\bsafe\b/i)
    expect(readSignals(report).filter((item) => item.severity === "risk")).toEqual([])
  })

  it("decodes the subject and the sender's name", () => {
    expect(report.subject).toBe("Spring sale")
    expect(report.from[0]).toMatchObject({ name: "Example Shöp", domain: "example-shop.com" })
  })
})

describe("a forged message", () => {
  const report = readMessage(PHISH)!
  const titles = readSignals(report).map((item) => item.title)

  it("ignores results planted by the sender", () => {
    const planted = report.auth.reports.find((item) => item.server === "mx.google.com")
    expect(planted?.trusted).toBe(false)
    expect(report.auth.dmarc.result).toBe("fail")
    expect(titles).toContain("One set of check results ignored")
  })

  it("fails the sender and says why", () => {
    expect(readVerdict(report)).toMatchObject({ state: "failed" })
    expect(titles).toEqual(
      expect.arrayContaining([
        "DMARC failed for paypal.com",
        "SPF soft fail for paypal.com",
        "Replies go to gmail.com, not paypal.com",
        "There is no Message-ID",
        "The receiving filter flagged it: phishing",
      ])
    )
  })

  it("takes the origin from the handoff and calls the older line unproven", () => {
    // the planted hop names 192.168.1.5 and smtp.paypal.com, which must not become the origin
    expect(report.route.origin?.ip).toBe("203.0.114.9")
    const planted = PHISH.replace("[192.168.1.5]", "[198.2.128.77]")
    expect(readMessage(planted)!.route.origin?.ip).toBe("203.0.114.9")
    expect(report.route.hops.map((hop) => hop.trust)).toEqual(["unproven", "yours", "yours"])
  })

  it("names a negative delay as clock skew", () => {
    expect(report.route.hops[1].delay).toBeLessThan(0)
    expect(titles.some((title) => title.startsWith("Clock skew: hop 2 is stamped"))).toBe(true)
  })

  it("explains what the filter concluded", () => {
    const notes = readFilters(report)
    expect(notes.find((note) => note.label === "Microsoft spam level")).toMatchObject({
      value: "9",
      meaning: "spam, high confidence",
      bad: true,
    })
    expect(notes.find((note) => note.label === "Microsoft combined check")?.value).toBe(
      "fail (000)"
    )
  })
})

describe("what the headers cannot settle", () => {
  it("does not treat missing results as failed or passed", () => {
    const report = readMessage("From: a@example.org\nSubject: hi")!
    expect(readVerdict(report).state).toBe("unknown")
    expect(report.route.hops).toEqual([])
    expect(readMessage("just some words")).toBeNull()
    expect(readVerdict(readMessage("Subject: hi")!).state).toBe("unknown")
  })

  it("does not count a pass for another domain", () => {
    const report = readMessage(
      [
        "Authentication-Results: mx.example.net; spf=pass smtp.mailfrom=bounce@mailer.example.org",
        "Received: from out.mailer.org (out.mailer.org [198.2.128.4]) by mx.example.net with ESMTPS id 1; Tue, 5 Mar 2024 12:00:00 +0000",
        "From: ceo@contoso.com",
        "Message-ID: <1@x>",
      ].join("\n")
    )!
    const verdict = readVerdict(report)
    expect(verdict.state).toBe("unconfirmed")
    expect(verdict.sentence).toContain("SPF passed only for mailer.example.org")
  })

  it("tells a signature that failed from one that could not be compared", () => {
    const detail = (result: string) =>
      readMessage(
        [
          `Authentication-Results: mx.example.net; dkim=${result} header.d=example.org`,
          "Received: from a.example.org (a.example.org [198.2.128.4]) by mx.example.net with ESMTPS id 1; Tue, 5 Mar 2024 12:00:00 +0000",
          "From: a@example.org",
        ].join("\n")
      )!.auth.dkim[0].detail
    expect(detail("fail (body hash did not verify)")).toContain("the message changed on the way")
    expect(detail("fail (no key for signature)")).toBe(
      "The signature of example.org could not be confirmed (no key for signature). That does not show that the message changed on the way."
    )
    expect(detail("policy (weak key)")).toContain("the receiver does not accept that signature")
  })

  it("explains microsoft's codes the way microsoft does", () => {
    const meanings = (codes: string) =>
      readFilters(
        readMessage(
          [
            `Authentication-Results: spf=pass; compauth=${codes}`,
            "Received: from a.example.org (198.2.128.4) by AM0.mail.protection.outlook.com (10.1.1.1) with Microsoft SMTP Server; Tue, 5 Mar 2024 12:00:00 +0000",
            "X-Forefront-Antispam-Report: SFV:SKI;SCL:-1;",
            "From: a@example.org",
          ].join("\n")
        )!
      ).map((note) => note.meaning)
    expect(meanings("fail reason=000")).toContain(
      "failed, and the domain asks for such mail to be quarantined or rejected"
    )
    expect(meanings("pass reason=703")).toEqual(
      expect.arrayContaining([
        "passed on the history of this sending system",
        "not filtered: an allowed IP address or internal mail",
      ])
    )
  })

  it("lets the reader claim the filter in front of their mail server", () => {
    const raw = [
      "Authentication-Results: spf=softfail (sender IP is 148.163.1.1) smtp.mailfrom=partner.com; dmarc=fail header.from=partner.com",
      "Received: from mx0a-001.pphosted.com (148.163.1.1) by AM0.mail.protection.outlook.com (10.1.1.1) with Microsoft SMTP Server; Tue, 5 Mar 2024 12:00:05 +0000",
      "Authentication-Results: ppops.net; spf=pass smtp.mailfrom=a@partner.com; dkim=pass header.d=partner.com; dmarc=pass header.from=partner.com",
      "Received: from mail.partner.com (mail.partner.com [198.2.128.4]) by mx0a-001.pphosted.com (PPS) with ESMTPS id 1; Tue, 5 Mar 2024 12:00:00 +0000",
      "From: a@partner.com",
    ].join("\n")
    const outside = readMessage(raw)!
    expect(outside.route.filter).toEqual({
      operator: "Proofpoint",
      host: "mx0a-001.pphosted.com",
      ip: "148.163.1.1",
    })
    expect(outside.route.origin?.ip).toBe("198.2.128.4")
    const own = readMessage(raw, { ownFilter: "Proofpoint" })!
    expect(own.route.handoff).toBe(0)
    expect(own.auth.reports.every((item) => item.trusted)).toBe(true)
    // the filter met the sender; the server behind it only met the filter
    expect(readVerdict(outside).state).toBe("failed")
    expect(readVerdict(own).state).toBe("confirmed")
  })

  it("does not believe a second set of results under the receiver's own name", () => {
    const report = readMessage(
      [
        "Authentication-Results: mx.example.net; spf=fail smtp.mailfrom=contoso.com; dmarc=fail header.from=contoso.com",
        "Received: from evil.top (evil.top [198.2.128.4]) by mx.example.net with ESMTP id 1; Tue, 5 Mar 2024 12:00:00 +0000",
        "Authentication-Results: mx.example.net; dmarc=pass header.from=contoso.com",
        "From: ceo@contoso.com",
      ].join("\n")
    )!
    expect(report.auth.reports.map((item) => item.trusted)).toEqual([true, false])
    expect(readVerdict(report).state).toBe("failed")
  })
})

describe("who can be believed", () => {
  const at = "; Tue, 5 Mar 2024 12:00:00 +0000"
  const PASS = "spf=pass smtp.mailfrom=bank.com; dkim=pass header.d=bank.com; dmarc=pass"
  const read = (...lines: string[]) =>
    readMessage(
      [...lines, "From: Boss <boss@bank.com>", "Message-ID: <1@bank.com>", ""].join("\n")
    )!

  it("finds the handoff between two customers of one service", () => {
    const tenant = read(
      `Received: from AM0EUR02FT012.eop-EUR02.prod.protection.outlook.com (2603:10a6:208:1::12) by DB7PR01MB4321.outlook.office365.com with Microsoft SMTP Server${at}`,
      "Authentication-Results: spf=pass smtp.mailfrom=other.onmicrosoft.com; dmarc=fail header.from=bank.com",
      `Received: from EUR05-DB8-obe.outbound.protection.outlook.com (40.107.1.1) by AM0EUR02FT012.mail.protection.outlook.com with Microsoft SMTP Server${at}`,
      `Authentication-Results: mx.microsoft.com; ${PASS} header.from=bank.com`,
      `Received: from mail.bank.com (198.2.128.4) by AM9.mail.protection.outlook.com with Microsoft SMTP Server${at}`
    )
    expect(tenant.route.handoff).toBe(1)
    expect(tenant.auth.reports.map((item) => item.trusted)).toEqual([true, false])
    expect(readVerdict(tenant).state).toBe("failed")

    const gmail = read(
      `Received: from mail-sor-f41.google.com (mail-sor-f41.google.com. [209.85.220.41]) by mx.google.com with SMTPS id 1${at}`,
      "Authentication-Results: mx.google.com; spf=pass smtp.mailfrom=x@evil.top; dmarc=fail header.from=bank.com",
      `Authentication-Results: mx.google.com; ${PASS} header.from=bank.com`,
      `Received: from x.bank.com (x.bank.com [198.2.128.4]) by mx.google.com with ESMTPS${at}`
    )
    expect(gmail.route.handoff).toBe(1)
    expect(readVerdict(gmail).state).toBe("failed")
  })

  it("stops trusting where the chain of servers breaks", () => {
    const report = read(
      `Received: from a.corp.net (a.corp.net [198.2.128.9]) by b.corp.net (Postfix) with ESMTP id 1${at}`,
      `Received: from x (x [198.2.128.4]) by mx.elsewhere.org with ESMTP id 2${at}`,
      `Authentication-Results: mx.elsewhere.org; ${PASS} header.from=bank.com`
    )
    expect(report.route.hops.map((hop) => hop.trust)).toEqual(["unproven", "yours"])
    expect(readVerdict(report).state).toBe("unknown")
  })

  it("does not trust results when no Received line shows who wrote them", () => {
    const report = read(`Authentication-Results: mx.google.com; ${PASS} header.from=bank.com`)
    expect(readVerdict(report)).toMatchObject({ state: "unknown" })
    expect(readVerdict(report).note).toContain("Received lines")
  })

  const HOP = `Received: from out (out.evil.top [198.2.128.4]) by mx.example.net with ESMTP id 1${at}`

  it("calls a forbidden server a failure, even without a DMARC result", () => {
    const report = read(
      "Authentication-Results: mx.example.net; spf=fail smtp.mailfrom=bank.com",
      HOP
    )
    expect(readVerdict(report).state).toBe("failed")
  })

  it("does not lend a pass to another sender", () => {
    const other = "Authentication-Results: mx.example.net; dmarc=pass header.from=evil.top"
    expect(readVerdict(read(other, HOP)).sentence).toContain("DMARC passed only for evil.top")
    const two = readVerdict(read(other, HOP, "From: x@evil.top"))
    expect(two.state).toBe("unconfirmed")
    expect(two.sentence).toContain("From names 2 senders")
  })

  it("does not align two customers of one shared domain", () => {
    const report = readMessage(
      [
        "Authentication-Results: mx.example.net; spf=pass smtp.mailfrom=evil.onmicrosoft.com",
        HOP,
        "From: a@contoso.onmicrosoft.com",
      ].join("\n")
    )!
    expect(report.auth.spf.aligned).toBe(false)
    expect(readVerdict(report).state).toBe("unconfirmed")
  })

  it("keeps the connecting address apart from one the sender claims", () => {
    const claimed = read(HOP, "X-Originating-IP: [198.2.128.77]").route.origin
    expect(claimed?.ip).toBe("198.2.128.4")
    expect(claimed?.why).toContain("198.2.128.77 in X-Originating-IP, a line anyone could have")
    const same = read("X-Sender-IP: 198.2.128.4", HOP).route.origin
    expect(same).toMatchObject({ ip: "198.2.128.4", hop: 0 })
    const forged = read(
      `Received: from gmail.com (198.2.128.4) by AM0.mail.protection.outlook.com with Microsoft SMTP Server${at}`,
      "X-Originating-IP: 198.2.128.77"
    ).route.origin
    expect(forged?.ip).toBe("198.2.128.4")
    expect(forged?.why).toContain("If that name is true")
  })

  it("does not call the receiver's own seal a relay", () => {
    expect(readMessage(GMAIL)!.auth.arc).toBeNull()
  })

  it("says when the name and the address do not belong together", () => {
    const report = readMessage(
      [HOP, "From: Microsoft account team <x2@dskr.top>", "Message-ID: <1@x>"].join("\n")
    )!
    expect(readSignals(report).map((item) => item.title)).toContain(
      "The name mentions Microsoft, but the address is at dskr.top"
    )
    const local = readMessage([HOP, "From: it@helpdesk.corp"].join("\n"))!
    expect(readVerdict(local).sentence).toContain("not a name that can exist on the public")
  })

  it("stays quick on headers made to be slow", () => {
    const started = performance.now()
    for (const unit of ["a", "(", "=", "a.", " ", '"', "<", ";"]) {
      const long = unit.repeat(200_000 / unit.length)
      readMessage(`Received: from ${long}\nReceived-SPF: ${long}\nFrom: ${long}\nDate: ${long}`)
    }
    readMessage(Array.from({ length: 10_000 }, (_, n) => `From: a${n}@b${n}.top`).join("\n"))
    expect(performance.now() - started).toBeLessThan(5000)
  })
})

describe("names", () => {
  it("finds the registrable domain", () => {
    expect(orgDomain("a.b.example.co.uk")).toBe("example.co.uk")
    expect(orgDomain("mail.example.com")).toBe("example.com")
    expect(orgDomain("192.0.2.1")).toBe("192.0.2.1")
  })

  it("spots imitations and leaves the real names alone", () => {
    expect(imitationOf("paypa1.com", [])?.of).toBe("paypal.com")
    expect(imitationOf("xn--80ak6aa92e.com", [])?.of).toBe("apple.com")
    expect(imitationOf("rnicrosoft.com", [])?.of).toBe("microsoft.com")
    expect(imitationOf("paypal-support.com", [])?.of).toBe("paypal.com")
    expect(imitationOf("contoso.co", ["contoso.com"])?.how).toContain("different ending")
    expect(imitationOf("mail.paypal.com", [])).toBeNull()
    expect(imitationOf("amazon.de", [])).toBeNull()
    expect(imitationOf("contoso.com", ["contoso.com"])).toBeNull()
  })

  it("writes delays in at most two units", () => {
    expect([0, 59_000, 60_000, 3_725_000, 90_000_000].map(formatDelay)).toEqual([
      "0 s",
      "59 s",
      "1 min",
      "1 h 2 min",
      "1 d 1 h",
    ])
  })
})
