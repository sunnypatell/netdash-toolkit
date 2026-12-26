export const EXAMPLES = [
  {
    label: "a forged sender",
    text: `Received: from DB7PR01MB4321.eurprd01.prod.exchangelabs.com (2603:10a6:10:5f::10)
 by AM0PR01MB1234.eurprd01.prod.exchangelabs.com with HTTPS; Mon, 4 Mar 2024 08:00:21 +0000
Received: from AM0EUR02FT012.eop-EUR02.prod.protection.outlook.com (2603:10a6:208:1:cafe::12)
 by DB7PR01MB4321.eurprd01.prod.exchangelabs.com (2603:10a6:10:5f::10) with Microsoft SMTP Server
 (version=TLS1_2, cipher=TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384) id 15.20.7339.36;
 Mon, 4 Mar 2024 08:00:19 +0000
Authentication-Results: spf=softfail (sender IP is 45.155.205.233)
 smtp.mailfrom=fabrikam.com; dkim=none (message not signed) header.d=none;
 dmarc=fail action=quarantine header.from=fabrikam.com;compauth=fail reason=000
Received: from vps7.cheap-hosting.top (45.155.205.233) by
 AM0EUR02FT012.mail.protection.outlook.com (10.13.54.12) with Microsoft SMTP Server
 id 15.20.7339.36; Mon, 4 Mar 2024 08:00:18 +0000
Authentication-Results: mx.google.com; dkim=pass header.d=fabrikam.com; dmarc=pass header.from=fabrikam.com
Received: from mailer01.fabrikam.com (mailer01.fabrikam.com [198.2.128.77])
 by relay.fabrikam.com (Postfix) with ESMTPS id 4TpKq1; Mon, 4 Mar 2024 08:04:00 +0000
From: Fabrikam Billing <billing@fabrikam.com>
Reply-To: contracts.desk@gmail.com
To: accounts@contoso.com
Subject: =?UTF-8?B?UGxlYXNlIHNpZ246IEludm9pY2UgODg0MQ==?=
Date: Mon, 4 Mar 2024 08:00:02 +0000
X-Forefront-Antispam-Report: CIP:45.155.205.233;CTRY:NL;LANG:en;SCL:9;SRV:;IPV:NLI;SFV:SPM;CAT:PHSH;DIR:INB;`,
  },
  {
    label: "a newsletter",
    text: `Delivered-To: reader@gmail.com
Received: by 2002:a05:6a10:a08a:b0:5c:9:1 with SMTP id q13csp1234567pxb;
        Tue, 5 Mar 2024 02:15:09 -0800 (PST)
Return-Path: <bounce-77@em.contoso-shop.com>
Received: from o1.em.contoso-shop.com (o1.em.contoso-shop.com. [198.2.128.10])
        by mx.google.com with ESMTPS id s1-20020a170902a50100b001da
        for <reader@gmail.com>
        (version=TLS1_3 cipher=TLS_AES_256_GCM_SHA384 bits=256/256);
        Tue, 05 Mar 2024 02:15:08 -0800 (PST)
Received-SPF: pass (google.com: domain of bounce-77@em.contoso-shop.com designates 198.2.128.10 as permitted sender) client-ip=198.2.128.10;
Authentication-Results: mx.google.com;
       dkim=pass header.i=@contoso-shop.com header.s=s1 header.b=AbCd1234;
       spf=pass (google.com: domain of bounce-77@em.contoso-shop.com designates 198.2.128.10 as permitted sender) smtp.mailfrom=bounce-77@em.contoso-shop.com;
       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=contoso-shop.com
Received: from app-7 (unknown [10.20.0.7])
        by o1.em.contoso-shop.com (Postfix) with ESMTP id 4TpqX12abc
        for <reader@gmail.com>; Tue,  5 Mar 2024 10:14:21 +0000 (UTC)
DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed; d=contoso-shop.com;
        s=s1; h=from:to:subject:date:message-id; bh=47DEQpj8HBSa; b=AbCd1234
From: Contoso Shop <news@contoso-shop.com>
To: reader@gmail.com
Subject: =?UTF-8?Q?New_in_the_shop_=E2=98=95?=
Date: Tue, 5 Mar 2024 10:14:20 +0000
Message-ID: <77.8841@app-7.contoso-shop.com>`,
  },
] as const
