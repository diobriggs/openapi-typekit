# Compatibility on real-world documents

openapi-typekit and openapi-typescript 7.13.0 run on every OpenAPI 3.x document in the [APIs.guru](https://apis.guru) directory and on curated large documents, with the same flags, and their outputs are compared byte for byte, as `npm run parity` compares them on upstream's examples. Each case is one document with one option set. When the outputs differ, every export's type is compared in both, and both are type-checked with strict settings, to find where only the text differs and where openapi-typescript's output doesn't compile. This page is written by `npm run compat -- --write-doc` in `packages/openapi-typekit`.

- **Documents:** 1820: 1800 from APIs.guru's directory and 20 curated, pinned 2027-01-02
- **Option sets:** 29: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`
- **Reference:** openapi-typescript 7.13.0, with `--default-non-nullable=false`
- **Candidate:** `src/cli.ts`, version 2.0.1
- **Commit:** `276e0f977069`
- **Run:** 2027-01-02, 10 jobs, 46.1 min, 7.6 h of runs and checks in all

## Summary

| Outcome                                     | Cases |  Share |
| ------------------------------------------- | ----: | -----: |
| Same bytes                                  | 51727 | 98.00% |
| Same types, different text                  |     0 |  0.00% |
| Different: known and reviewed               |     0 |  0.00% |
| Different: reference output doesn't compile |    29 |  0.05% |
| Different: unexpected                       |   937 |  1.78% |
| Reference fails                             |     0 |  0.00% |
| Candidate fails                             |     0 |  0.00% |
| Both fail                                   |     0 |  0.00% |
| Timeout                                     |     0 |  0.00% |
| Skipped: external references                |    87 |  0.16% |
| Skipped: document changed                   |     0 |  0.00% |
| Skipped: document missing                   |     0 |  0.00% |
| **All**                                     | 52780 |   100% |

### By option set

| Option set                               | Same bytes | Same types | Known | Reference doesn't compile | Unexpected | Reference fails | Candidate fails | Both fail | Timeout | Skipped |
| ---------------------------------------- | ---------: | ---------: | ----: | ------------------------: | ---------: | --------------: | --------------: | --------: | ------: | ------: |
| `default`                                |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `enum`                                   |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `enum-values`                            |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `conditional-enums`                      |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `dedupe-enums`                           |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `export-type`                            |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `immutable`                              |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `additional-properties`                  |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `empty-objects-unknown`                  |       1797 |          0 |     0 |                         1 |         19 |               0 |               0 |         0 |       0 |       3 |
| `properties-required-by-default`         |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `array-length`                           |       1721 |          0 |     0 |                         1 |         95 |               0 |               0 |         0 |       0 |       3 |
| `path-params-as-types`                   |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `alphabetize`                            |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `exclude-deprecated`                     |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `root-types`                             |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `root-types-no-schema-prefix`            |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `root-types-keep-casing`                 |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `make-paths-enum`                        |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `generate-path-params`                   |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `read-write-markers`                     |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `enum+enum-values`                       |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `enum+dedupe-enums`                      |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `enum+conditional-enums`                 |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `root-types+root-types-no-schema-prefix` |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `root-types+root-types-keep-casing`      |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `root-types+enum`                        |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `immutable+export-type`                  |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |
| `array-length+immutable`                 |       1721 |          0 |     0 |                         1 |         95 |               0 |               0 |         0 |       0 |       3 |
| `read-write-markers+immutable`           |       1788 |          0 |     0 |                         1 |         28 |               0 |               0 |         0 |       0 |       3 |

## Unexpected differences (937)

### `OAI/learn.openapis.org/examples/v3.2/3.2-query-example.yaml`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 13 @@
              path?: never;
              cookie?: never;
+             querystring?: never;
          };
          get?: never;
```

### `OAI/learn.openapis.org/examples/v3.2/3.2-tags-example.yaml`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `paths`.

```diff
@@ line 13 @@
              path?: never;
              cookie?: never;
+             querystring?: never;
          };
          /** List all flights */
```

### `amadeus.com/2.2.0`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 553 @@
               */
              originDestinations: [
+                 components["schemas"]["OriginDestination"]
              ] | [
+                 components["schemas"]["OriginDestination"],
                  components["schemas"]["OriginDestination"]
              ] | [
```

### `amazonaws.com:acm-pca/2017-08-22`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 837 @@
          ActionType: "IssueCertificate" | "GetCertificate" | "ListPermissions";
          ActionList: [
+             components["schemas"]["ActionType"]
          ] | [
+             components["schemas"]["ActionType"],
              components["schemas"]["ActionType"]
          ] | [
```

### `amazonaws.com:alexaforbusiness/2017-11-09`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3359 @@
          NextWiFiPassword: string;
          TrustAnchorList: [
+             components["schemas"]["TrustAnchor"]
          ] | [
+             components["schemas"]["TrustAnchor"],
              components["schemas"]["TrustAnchor"]
          ] | [
```

### `amazonaws.com:appmesh/2019-01-25`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 733 @@
          Boolean: boolean;
          CertificateAuthorityArns: [
+             components["schemas"]["Arn"]
          ] | [
+             components["schemas"]["Arn"],
              components["schemas"]["Arn"]
          ] | [
```

### `amazonaws.com:appstream/2016-12-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2274 @@
          };
          AccessEndpointList: [
+             components["schemas"]["AccessEndpoint"]
          ] | [
+             components["schemas"]["AccessEndpoint"],
              components["schemas"]["AccessEndpoint"]
          ] | [
```

### `amazonaws.com:chime/2018-05-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3472 @@
          DataRetentionInHours: number;
          StreamingNotificationTargetList: [
+             components["schemas"]["StreamingNotificationTarget"]
          ] | [
+             components["schemas"]["StreamingNotificationTarget"],
              components["schemas"]["StreamingNotificationTarget"]
          ] | [
```

### `amazonaws.com:cloudformation/2010-05-15`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2592 @@
          };
          StackResourceDriftStatusFilters: [
+             components["schemas"]["StackResourceDriftStatus"]
          ] | [
+             components["schemas"]["StackResourceDriftStatus"],
              components["schemas"]["StackResourceDriftStatus"]
          ] | [
```

### `amazonaws.com:codeguru-reviewer/2019-09-19`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 544 @@
          FindingsCount: number;
          JobStates: [
+             components["schemas"]["JobState"]
          ] | [
+             components["schemas"]["JobState"],
              components["schemas"]["JobState"]
          ] | [
```

### `amazonaws.com:codeguruprofiler/2019-07-18`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 610 @@
          ActionGroup: "agentPermissions";
          Channels: [
+             components["schemas"]["Channel"]
          ] | [
+             components["schemas"]["Channel"],
              components["schemas"]["Channel"]
          ];
```

### `amazonaws.com:cognito-idp/2016-04-18`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3765 @@
          AccessTokenValidityType: number;
          RecoveryMechanismsType: [
+             components["schemas"]["RecoveryOptionType"]
          ] | [
+             components["schemas"]["RecoveryOptionType"],
              components["schemas"]["RecoveryOptionType"]
          ];
```

### `amazonaws.com:comprehend/2017-11-27`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3573 @@
          DocumentReadMode: "SERVICE_DEFAULT" | "FORCE_DOCUMENT_READ_ACTION";
          ListOfDocumentReadFeatureTypes: [
+             components["schemas"]["DocumentReadFeatureTypes"]
          ] | [
+             components["schemas"]["DocumentReadFeatureTypes"],
              components["schemas"]["DocumentReadFeatureTypes"]
          ];
```

### `amazonaws.com:config/2014-11-12`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3701 @@
          };
          ConformancePackComplianceSummaryList: [
+             components["schemas"]["ConformancePackComplianceSummary"]
          ] | [
+             components["schemas"]["ConformancePackComplianceSummary"],
              components["schemas"]["ConformancePackComplianceSummary"]
          ] | [
```

### `amazonaws.com:connect/2017-08-08`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 4354 @@
          };
          ParticipantTimerConfigList: [
+             components["schemas"]["ParticipantTimerConfiguration"]
          ] | [
+             components["schemas"]["ParticipantTimerConfiguration"],
              components["schemas"]["ParticipantTimerConfiguration"]
          ] | [
```

### `amazonaws.com:customer-profiles/2020-08-15`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1439 @@
          OperatorPropertiesKeys: "VALUE" | "VALUES" | "DATA_TYPE" | "UPPER_BOUND" | "LOWER_BOUND" | "SOURCE_DATA_TYPE" | "DESTINATION_DATA_TYPE" | "VALIDATION_AC…
          foundByList: [
+             components["schemas"]["FoundByKeyValue"]
          ] | [
+             components["schemas"]["FoundByKeyValue"],
              components["schemas"]["FoundByKeyValue"]
          ] | [
```

### `amazonaws.com:datasync/2018-11-09`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1725 @@
          AgentArn: string;
          AgentArnList: [
+             components["schemas"]["AgentArn"]
          ] | [
+             components["schemas"]["AgentArn"],
              components["schemas"]["AgentArn"]
          ] | [
```

### `amazonaws.com:devicefarm/2015-06-23`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3880 @@
          SecurityGroupId: string;
          SecurityGroupIds: [
+             components["schemas"]["NonEmptyString"]
          ] | [
+             components["schemas"]["NonEmptyString"],
              components["schemas"]["NonEmptyString"]
          ] | [
```

### `amazonaws.com:dlm/2018-01-12`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 152 @@
          TargetTagList: components["schemas"]["Tag"][];
          ScheduleList: [
+             components["schemas"]["Schedule"]
          ] | [
+             components["schemas"]["Schedule"],
              components["schemas"]["Schedule"]
          ] | [
```

### `amazonaws.com:dynamodb/2012-08-10`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2570 @@
          IndexName: string;
          KeySchema: [
+             components["schemas"]["KeySchemaElement"]
          ] | [
+             components["schemas"]["KeySchemaElement"],
              components["schemas"]["KeySchemaElement"]
          ];
```

### `amazonaws.com:ec2/2016-11-15`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 20913 @@
          };
          ClassicLoadBalancers: [
+             components["schemas"]["ClassicLoadBalancer"] & unknown
          ] | [
+             components["schemas"]["ClassicLoadBalancer"] & unknown,
              components["schemas"]["ClassicLoadBalancer"] & unknown
          ] | [
```

### `amazonaws.com:eventbridge/2015-10-07`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2590 @@
          };
          RunCommandTargets: [
+             components["schemas"]["RunCommandTarget"]
          ] | [
+             components["schemas"]["RunCommandTarget"],
              components["schemas"]["RunCommandTarget"]
          ] | [
```

### `amazonaws.com:events/2015-10-07`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2318 @@
          };
          RunCommandTargets: [
+             components["schemas"]["RunCommandTarget"]
          ] | [
+             components["schemas"]["RunCommandTarget"],
              components["schemas"]["RunCommandTarget"]
          ] | [
```

### `amazonaws.com:firehose/2015-08-04`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1146 @@
          RetryDurationInSeconds: number;
          SecurityGroupIdList: [
+             components["schemas"]["NonEmptyStringWithoutWhitespace"]
          ] | [
+             components["schemas"]["NonEmptyStringWithoutWhitespace"],
              components["schemas"]["NonEmptyStringWithoutWhitespace"]
          ] | [
```

### `amazonaws.com:forecast/2018-06-26`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2283 @@
          };
          AdditionalDatasets: [
+             components["schemas"]["AdditionalDataset"]
          ] | [
+             components["schemas"]["AdditionalDataset"],
              components["schemas"]["AdditionalDataset"]
          ];
```

### `amazonaws.com:fsx/2018-03-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2533 @@
          IpAddress: string;
          DnsIps: [
+             components["schemas"]["IpAddress"]
          ] | [
+             components["schemas"]["IpAddress"],
              components["schemas"]["IpAddress"]
          ] | [
```

### `amazonaws.com:gamelift/2015-10-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 4263 @@
          SortOrder: "ASCENDING" | "DESCENDING";
          LocationFilterList: [
+             components["schemas"]["LocationFilter"]
          ] | [
+             components["schemas"]["LocationFilter"],
              components["schemas"]["LocationFilter"]
          ];
```

### `amazonaws.com:globalaccelerator/2018-08-08`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1801 @@
          PortNumber: number;
          CustomRoutingProtocols: [
+             components["schemas"]["CustomRoutingProtocol"]
          ] | [
+             components["schemas"]["CustomRoutingProtocol"],
              components["schemas"]["CustomRoutingProtocol"]
          ];
```

### `amazonaws.com:health/2016-08-04`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 587 @@
          tagFilter: components["schemas"]["tagSet"][];
          entityStatusCodeList: [
+             components["schemas"]["entityStatusCode"]
          ] | [
+             components["schemas"]["entityStatusCode"],
              components["schemas"]["entityStatusCode"]
          ] | [
```

### `amazonaws.com:iot/2015-05-28`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3997 @@
          InProgressTimeoutInMinutes: number;
          RetryCriteriaList: [
+             components["schemas"]["RetryCriteria"]
          ] | [
+             components["schemas"]["RetryCriteria"],
              components["schemas"]["RetryCriteria"]
          ];
```

### `amazonaws.com:kendra/2019-02-03`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2407 @@
          Boolean: boolean;
          EntityFilter: [
+             components["schemas"]["AlfrescoEntity"]
          ] | [
+             components["schemas"]["AlfrescoEntity"],
              components["schemas"]["AlfrescoEntity"]
          ] | [
```

### `amazonaws.com:kinesis/2013-12-02`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1114 @@
          };
          MetricsNameList: [
+             components["schemas"]["MetricsName"]
          ] | [
+             components["schemas"]["MetricsName"],
              components["schemas"]["MetricsName"]
          ] | [
```

### `amazonaws.com:kinesisanalyticsv2/2018-05-23`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1846 @@
          SecurityGroupId: string;
          SecurityGroupIds: [
+             components["schemas"]["SecurityGroupId"]
          ] | [
+             components["schemas"]["SecurityGroupId"],
              components["schemas"]["SecurityGroupId"]
          ] | [
```

### `amazonaws.com:kinesisvideo/2017-09-30`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 774 @@
          };
          ListOfProtocols: [
+             components["schemas"]["ChannelProtocol"]
          ] | [
+             components["schemas"]["ChannelProtocol"],
              components["schemas"]["ChannelProtocol"]
          ] | [
```

### `amazonaws.com:lex-models/2017-04-19`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1808 @@
          BotMetadataList: components["schemas"]["BotMetadata"][];
          BotVersions: [
+             components["schemas"]["Version"]
          ] | [
+             components["schemas"]["Version"],
              components["schemas"]["Version"]
          ] | [
```

### `amazonaws.com:license-manager/2018-08-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1824 @@
          AllowedOperation: "CreateGrant" | "CheckoutLicense" | "CheckoutBorrowLicense" | "CheckInLicense" | "ExtendConsumptionLicense" | "ListPurchasedLicenses" …
          AllowedOperationList: [
+             components["schemas"]["AllowedOperation"]
          ] | [
+             components["schemas"]["AllowedOperation"],
              components["schemas"]["AllowedOperation"]
          ] | [
```

### `amazonaws.com:location/2020-11-19`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1214 @@
          ];
          ApiKeyRestrictionsAllowReferersList: [
+             components["schemas"]["RefererPattern"]
          ] | [
+             components["schemas"]["RefererPattern"],
              components["schemas"]["RefererPattern"]
          ] | [
```

### `amazonaws.com:lookoutmetrics/2017-07-25`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 761 @@
          TagValue: string;
          MetricNameList: [
+             components["schemas"]["MetricName"]
          ] | [
+             components["schemas"]["MetricName"],
              components["schemas"]["MetricName"]
          ] | [
```

### `amazonaws.com:mediastore/2017-09-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 677 @@
          MethodName: "PUT" | "GET" | "DELETE" | "HEAD";
          AllowedMethods: [
+             components["schemas"]["MethodName"]
          ] | [
+             components["schemas"]["MethodName"],
              components["schemas"]["MethodName"]
          ] | [
```

### `amazonaws.com:meteringmarketplace/2016-01-14`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 200 @@
          };
          TagList: [
+             components["schemas"]["Tag"]
          ] | [
+             components["schemas"]["Tag"],
              components["schemas"]["Tag"]
          ] | [
```

### `amazonaws.com:models.lex.v2/2020-08-07`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2110 @@
          BotFilterOperator: "CO" | "EQ" | "NE";
          BotFilters: [
+             components["schemas"]["BotFilter"]
          ] | [
+             components["schemas"]["BotFilter"],
              components["schemas"]["BotFilter"]
          ];
```

### `amazonaws.com:monitoring/2010-08-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1520 @@
          MetricDataResultMessages: components["schemas"]["MessageData"][];
          Statistics: [
+             components["schemas"]["Statistic"]
          ] | [
+             components["schemas"]["Statistic"],
              components["schemas"]["Statistic"]
          ] | [
```

### `amazonaws.com:mwaa/2020-07-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 206 @@
          };
          SecurityGroupList: [
+             components["schemas"]["SecurityGroupId"]
          ] | [
+             components["schemas"]["SecurityGroupId"],
              components["schemas"]["SecurityGroupId"]
          ] | [
```

### `amazonaws.com:outposts/2019-12-03`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 674 @@
          RackElevation: number;
          AvailabilityZoneIdList: [
+             components["schemas"]["AvailabilityZoneId"]
          ] | [
+             components["schemas"]["AvailabilityZoneId"],
              components["schemas"]["AvailabilityZoneId"]
          ] | [
```

### `amazonaws.com:pi/2018-02-27`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 316 @@
          DimensionKeyDetailList: components["schemas"]["DimensionKeyDetail"][];
          DimensionsMetricList: [
+             components["schemas"]["RequestString"]
          ] | [
+             components["schemas"]["RequestString"],
              components["schemas"]["RequestString"]
          ] | [
```

### `amazonaws.com:quicksight/2018-04-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3821 @@
          ColorList: components["schemas"]["HexColor"][];
          ColorScaleColorList: [
+             components["schemas"]["DataColor"],
+             components["schemas"]["DataColor"]
          ] | [
+             components["schemas"]["DataColor"],
+             components["schemas"]["DataColor"],
              components["schemas"]["DataColor"]
          ];
```

### `amazonaws.com:resource-groups/2017-11-27`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 612 @@
          GroupFilterName: "resource-type" | "configuration-type";
          GroupFilterValues: [
+             components["schemas"]["GroupFilterValue"]
          ] | [
+             components["schemas"]["GroupFilterValue"],
              components["schemas"]["GroupFilterValue"]
          ] | [
```

### `amazonaws.com:robomaker/2018-06-29`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1652 @@
          Subnets: components["schemas"]["NonEmptyString"][];
          SecurityGroups: [
+             components["schemas"]["NonEmptyString"]
          ] | [
+             components["schemas"]["NonEmptyString"],
              components["schemas"]["NonEmptyString"]
          ] | [
```

### `amazonaws.com:sagemaker-featurestore-runtime/2020-07-01`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 172 @@
          };
          TargetStores: [
+             components["schemas"]["TargetStore"]
          ] | [
+             components["schemas"]["TargetStore"],
              components["schemas"]["TargetStore"]
          ];
```

### `amazonaws.com:sagemaker/2017-07-24`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 11760 @@
          };
          AutoMLInputDataConfig: [
+             components["schemas"]["AutoMLChannel"]
          ] | [
+             components["schemas"]["AutoMLChannel"],
              components["schemas"]["AutoMLChannel"]
          ];
```

### `amazonaws.com:sesv2/2019-09-27`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2032 @@
          UseCaseDescription: string;
          AdditionalContactEmailAddresses: [
+             components["schemas"]["AdditionalContactEmailAddress"]
          ] | [
+             components["schemas"]["AdditionalContactEmailAddress"],
              components["schemas"]["AdditionalContactEmailAddress"]
          ] | [
```

### `amazonaws.com:ssm-incidents/2018-05-10`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 734 @@
          };
          ChatbotSnsConfigurationSet: [
+             components["schemas"]["SnsArn"]
          ] | [
+             components["schemas"]["SnsArn"],
              components["schemas"]["SnsArn"]
          ] | [
```

### `amazonaws.com:ssm/2014-11-06`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 5807 @@
          };
          CommandFilterList: [
+             components["schemas"]["CommandFilter"]
          ] | [
+             components["schemas"]["CommandFilter"],
              components["schemas"]["CommandFilter"]
          ] | [
```

### `amazonaws.com:storagegateway/2013-06-30`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3986 @@
          MinuteOfHour: number;
          DaysOfWeek: [
+             components["schemas"]["DayOfWeek"]
          ] | [
+             components["schemas"]["DayOfWeek"],
              components["schemas"]["DayOfWeek"]
          ] | [
```

### `amazonaws.com:streams.dynamodb/2012-08-10`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 383 @@
          };
          KeySchema: [
+             components["schemas"]["KeySchemaElement"]
          ] | [
+             components["schemas"]["KeySchemaElement"],
              components["schemas"]["KeySchemaElement"]
          ];
```

### `amazonaws.com:synthetics/2017-10-11`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 730 @@
          DeleteGroupRequest: Record<string, never>;
          DescribeCanariesLastRunNameFilter: [
+             components["schemas"]["CanaryName"]
          ] | [
+             components["schemas"]["CanaryName"],
              components["schemas"]["CanaryName"]
          ] | [
```

### `amazonaws.com:textract/2018-06-27`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 554 @@
          };
          DocumentPages: [
+             components["schemas"]["Document"]
          ] | [
+             components["schemas"]["Document"],
              components["schemas"]["Document"]
          ];
```

### `amazonaws.com:transfer/2018-11-05`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2124 @@
          PreAuthenticationLoginBanner: string;
          Protocols: [
+             components["schemas"]["Protocol"]
          ] | [
+             components["schemas"]["Protocol"],
              components["schemas"]["Protocol"]
          ] | [
```

### `amazonaws.com:wafv2/2019-07-29`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2536 @@
          };
          ResponseInspectionBodyContainsSuccessStrings: [
+             components["schemas"]["SuccessValue"]
          ] | [
+             components["schemas"]["SuccessValue"],
              components["schemas"]["SuccessValue"]
          ] | [
```

### `amazonaws.com:workspaces/2015-04-08`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2202 @@
          Application: "Microsoft_Office_2016" | "Microsoft_Office_2019";
          ApplicationList: [
+             components["schemas"]["Application"]
          ] | [
+             components["schemas"]["Application"],
              components["schemas"]["Application"]
          ] | [
```

### `asana.com/1.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 7043 @@
              /** @description *Conditional*. Only relevant for custom fields of type `enum`. This array specifies the possible values which an `enum` custom fiel…
              enum_options?: components["schemas"]["EnumOption"][];
-             enum_value?: components["schemas"]["EnumOption"] & Record<string, never>;
+             enum_value?: components["schemas"]["EnumOption"];
              /** @description *Conditional*. Only relevant for custom fields of type `multi_enum`. This object is the chosen values of a `multi_enum` custom fiel…
              multi_enum_values?: components["schemas"]["EnumOption"][];
```

### `ato.gov.au/0.0.6`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `paths`.

```diff
@@ line 3382 @@
              readonly toDate?: string;
          };
-         "address-type": components["schemas"]["type"] & Record<string, never>;
+         "address-type": components["schemas"]["type"];
          addressId: components["schemas"]["resourceId"] & string;
          /** @description The Business Name resource. */
```

### `beezup.com/2.0`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 7274 @@
              categoryPath?: components["schemas"]["BeezUP.Common.CatalogCategoryPath"];
              columnIdList?: [
+                 components["schemas"]["BeezUP.Common.CatalogColumnId"]
              ] | [
+                 components["schemas"]["BeezUP.Common.CatalogColumnId"],
                  components["schemas"]["BeezUP.Common.CatalogColumnId"]
              ] | [
```

### `betfair.com/1.0.1423`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `paths`.

```diff
@@ line 82 @@
          HeartbeatMessage: {
              op: "HeartbeatMessage";
-         } & (Omit<components["schemas"]["RequestMessage"], "op"> & Record<string, never>);
+         } & Omit<components["schemas"]["RequestMessage"], "op">;
          KeyLineDefinition: {
              kl?: components["schemas"]["KeyLineSelection"][];
```

### `bitbucket.org/2.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `paths`.

```diff
@@ line 23967 @@
              name?: string;
          };
-         pipeline_commit_target: Omit<components["schemas"]["pipeline_target"], "type"> & ({
+         pipeline_commit_target: {
+             type: "pipeline_commit_target";
+         } & (Omit<components["schemas"]["pipeline_target"], "type"> & ({
              commit?: components["schemas"]["commit"];
              selector?: components["schemas"]["pipeline_selector"];
```

### `cloudflare/api-schemas/openapi.json`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 5, candidate 5. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 63850 @@
          access_app_req_embedded_policies: {
              /** @description The policies that Access applies to the application, in ascending order of precedence. Items can reference existing policies or cre…
-             policies?: (components["schemas"]["access_app_policy_link"] | (string & components["schemas"]["access_uuid-2"]) | (Record<string, never> & {
+             policies?: (components["schemas"]["access_app_policy_link"] | (string & components["schemas"]["access_uuid-2"]) | ({
                  id?: components["schemas"]["access_uuid-2"];
              } & components["schemas"]["access_app_policy_request"]))[];
line 75523: TS2502 'brapi_CrawlJsonValue' is referenced directly or indirectly in its own type annotation.
line 83079: TS2502 'cws_JSONValue' is referenced directly or indirectly in its own type annotation.
line 93294: TS2502 'flagship_JsonValue' is referenced directly or indirectly in its own type annotation.
line 75523: TS2502 'brapi_CrawlJsonValue' is referenced directly or indirectly in its own type annotation.
line 83079: TS2502 'cws_JSONValue' is referenced directly or indirectly in its own type annotation.
line 93294: TS2502 'flagship_JsonValue' is referenced directly or indirectly in its own type annotation.
```

### `docker.com:engine/1.33`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `operations`, `paths`.

```diff
@@ line 5683 @@
          requestBody?: {
              content: {
-                 "application/json": components["schemas"]["ConfigSpec"] & Record<string, never>;
+                 "application/json": components["schemas"]["ConfigSpec"];
              };
          };
```

### `docker.com:hub/beta`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `paths`.

```diff
@@ line 503 @@
                  content: {
                      "application/json": {
-                         restricted_images: components["schemas"]["restricted_images"] & Record<string, never>;
+                         restricted_images: WithRequired<components["schemas"]["restricted_images"], "enabled" | "allow_official_images" | "allow_verified_publis…
                      };
                  };
```

### `flat.io/2.13.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3231 @@
          };
          /** @description User details */
-         UserDetails: components["schemas"]["UserPublic"] & {
+         UserDetails: {
+             type: "UserDetails";
+         } & (Omit<components["schemas"]["UserPublic"], "type"> & {
              /** @description The ID of the user profile cover picture */
              coverPictureFile?: string | null;
```

### `github/rest-api-description/descriptions-next/api.github.com/api.github.com.json`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `operations`, `paths`.

```diff
@@ line 108186 @@
                                  /** @description Pull request conversation and inline review comment types to match. */
                                  comment_types: [
+                                     "timeline_comment" | "review_comment"
                                  ] | [
+                                     "timeline_comment" | "review_comment",
                                      "timeline_comment" | "review_comment"
                                  ];
```

### `github/rest-api-description/descriptions/api.github.com/api.github.com.json`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `operations`, `paths`.

```diff
@@ line 103943 @@
                                  /** @description Pull request conversation and inline review comment types to match. */
                                  comment_types: [
+                                     "timeline_comment" | "review_comment"
                                  ] | [
+                                     "timeline_comment" | "review_comment",
                                      "timeline_comment" | "review_comment"
                                  ];
```

### `here.com:tracking/2.1.191`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `paths`.

```diff
@@ line 43858 @@
                              /** @description A token that can be used to retrieve the next page of the response. */
                              pageToken?: string;
-                         } & Record<string, never> & {
+                         } & {
                              data?: {
                                  /**
```

### `influxdata.com/2.0.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2313 @@
          Cells: components["schemas"]["Cell"][];
          CellsWithViewProperties: components["schemas"]["CellWithViewProperties"][];
-         Check: {
-             type: "Check";
-         } & Omit<components["schemas"]["CheckDiscriminator"], "type">;
+         Check: components["schemas"]["CheckDiscriminator"];
          CheckBase: {
              /** Format: date-time */
```

### `ix-api.net/2.1.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 951 @@
  export interface components {
      schemas: {
-         Account: components["schemas"]["AccountPartial"] & Record<string, never>;
+         Account: WithRequired<components["schemas"]["AccountPartial"], "state" | "name" | "metro_area_network_presence" | "id">;
          /**
           * PartialAccount
```

### `izettle.com:products/1.0.0`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 679 @@
          VariantOptionDefinitions: {
              definitions: [
+                 components["schemas"]["VariantOptionDefinition"]
              ] | [
+                 components["schemas"]["VariantOptionDefinition"],
                  components["schemas"]["VariantOptionDefinition"]
              ] | [
```

### `just-eat.co.uk/1.0.0`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `paths`.

```diff
@@ line 8869 @@
                          /** @description One or more lines representing the street address. */
                          lines?: ([
+                             string
                          ] | [
+                             string,
                              string
                          ] | [
```

### `linqr.app/2.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 441 @@
               * @description `data` property allows you to specify personal information stored as electronic business card in the QR Code. The number and type of…
               */
-             data: Omit<components["schemas"]["ContactData"], "encoding">;
+             data: components["schemas"]["ContactData"];
              /**
               * Image
```

### `microsoft.com:graph-beta/1.0.1`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 348411 @@
              /** @description The GUID of the user. */
              userId?: string | null;
+         } & {
+             /**
+              * @description discriminator enum property added by openapi-typescript
+              * @enum {string}
+              */
+             "@odata.type": "#microsoft.graph.aadUserConversationMember";
          };
          /** Collection of aadUserConversationMember */
```

### `microsoft.com:graph/1.0.1`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 185635 @@
              /** @description The guid of the user. */
              userId?: string | null;
+         } & {
+             /**
+              * @description discriminator enum property added by openapi-typescript
+              * @enum {string}
+              */
+             "@odata.type": "#microsoft.graph.aadUserConversationMember";
          };
          /** Collection of aadUserConversationMember */
```

### `monarchinitiative.org/1.1.14`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 3459 @@
              reference?: components["schemas"]["IcNode"];
          };
-         Relation: components["schemas"]["NamedObject"] & Record<string, never>;
+         Relation: components["schemas"]["NamedObject"];
          RelationRef: components["schemas"]["NamedObjectCore"] & {
              /**
```

### `nexmo.com:messages-olympus/1.4.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `operations`, `paths`.

```diff
@@ line 1192 @@
                          url: unknown;
                      };
-                 } & components["schemas"]["channelOptionsWhatsapp"]) | (unknown & components["schemas"]["Template"] & components["schemas"]["channelOptionsWhats…
-                     whatsapp?: {
+                 } & components["schemas"]["channelOptionsWhatsapp"]) | (components["schemas"]["Template"] & components["schemas"]["channelOptionsWhatsapp"] & {
+                     whatsapp: {
                          /**
                           * @description The [BCP 47](https://en.wikipedia.org/wiki/IETF_language_tag) language of the template. See [the WhatsApp documentation]…
```

### `nexmo.com:voice/1.3.10`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 163 @@
          /** @example wss://example.com/socket */
          AddressWebsocket: string;
-         CreateCallRequestAnswerUrl: unknown & {
+         CreateCallRequestAnswerUrl: {
              /**
               * @description The HTTP method used to send event information to answer_url.
```

### `openai.com/1.2.0`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 576 @@
               */
              stop?: (string | ([
+                 string
              ] | [
+                 string,
                  string
              ] | [
```

### `openai/openai-openapi/openapi.yaml`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 14736 @@
          };
          /** @description Server events for Live. Response lifecycle events are wrapped inside response.event; dispatch the nested event by its full type and tol…
-         LiveServerEvent: Omit<components["schemas"]["LiveServerEvent-2"], "type">;
+         LiveServerEvent: components["schemas"]["LiveServerEvent-2"];
          /** @description Create a Live session with a WebRTC SDP offer or place an outbound SIP call. Follow the [Live prompting guide](https://developers.opena…
          LiveSessionCreateRequest: {
```

### `plaid.com/2020-09-14_1.334.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 3, candidate 3. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 9282 @@
           * @description The schedule that the payment will be executed on. If a schedule is provided, the payment is automatically set up as a standing order. I…
           */
-         ExternalPaymentScheduleGet: (WithRequired<components["schemas"]["ExternalPaymentScheduleBase"], "adjusted_start_date" | "end_date" | "interval" | "inter…
+         ExternalPaymentScheduleGet: WithRequired<components["schemas"]["ExternalPaymentScheduleBase"], "adjusted_start_date" | "end_date" | "interval" | "interv…
          /**
           * ExternalPaymentScheduleRequest
line 5912: TS2344 Type '"error_type" | "error_code" | "error_message" | "display_message"' does not satisfy the constraint 'never'.   Type '"error_type"' is not assignable to type 'never'.
line 9282: TS2344 Type '"adjusted_start_date" | "end_date" | "interval" | "interval_execution_day" | "start_date"' does not satisfy the constraint 'never'.   Type '"adjusted_start_date"' is not assignable to type 'never'.
line 9289: TS2344 Type '"interval" | "interval_execution_day" | "start_date"' does not satisfy the constraint 'never'.   Type '"interval"' is not assignable to type 'never'.
line 5912: TS2344 Type '"error_type" | "error_code" | "error_message" | "display_message"' does not satisfy the constraint 'never'.   Type '"error_type"' is not assignable to type 'never'.
line 9282: TS2344 Type '"adjusted_start_date" | "end_date" | "interval" | "interval_execution_day" | "start_date"' does not satisfy the constraint 'never'.   Type '"adjusted_start_date"' is not assignable to type 'never'.
line 9289: TS2344 Type '"interval" | "interval_execution_day" | "start_date"' does not satisfy the constraint 'never'.   Type '"interval"' is not assignable to type 'never'.
```

### `portfoliooptimizer.io/1.0.9`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `paths`.

```diff
@@ line 1071 @@
                                  /** @description assetHierarchicalClassification[i] is the i+1-th level of the hierarchical classification of the asset, from th…
                                  assetHierarchicalClassification: [
+                                     string | number
                                  ] | [
+                                     string | number,
                                      string | number
                                  ] | [
```

### `rebilly.com/2.1`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 6808 @@
          /** @description Invalid data was sent. */
          InvalidError: components["schemas"]["Error"] & components["schemas"]["ValidationErrorExtensions"];
-         Invoice: components["schemas"]["CommonInvoice"] & unknown & {
+         Invoice: components["schemas"]["CommonInvoice"] & {
              /** @description Any embedded objects available that are requested by the `expand` querystring parameter. */
              readonly _embedded?: (components["schemas"]["CustomerEmbed"] | components["schemas"]["WebsiteEmbed"] | components["schemas"]["OrganizationEmbed"] | …
```

### `sendgrid.com/1.0.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 8382 @@
           *     }
           */
-         senderID: components["schemas"]["sender-id-request"] & {
+         senderID: WithRequired<components["schemas"]["sender-id-request"], "nickname" | "address" | "city" | "country"> & {
              /** @description The time the sender identity was created. */
              created_at?: number;
```

### `svix.com/1.4`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1305 @@
               */
              channels?: ([
+                 string
              ] | [
+                 string,
                  string
              ] | [
```

### `telnyx.com/2.0.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 23940 @@
              content: {
                  "application/json": {
-                     data?: components["schemas"]["Comment"] & Record<string, never>;
+                     data?: components["schemas"]["Comment"];
                  };
              };
```

### `twitter.com:current/2.61`

Option sets: `array-length`, `array-length+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2797 @@
              id: components["schemas"]["PollId"];
              options: [
+                 components["schemas"]["PollOption"],
+                 components["schemas"]["PollOption"]
              ] | [
+                 components["schemas"]["PollOption"],
+                 components["schemas"]["PollOption"],
                  components["schemas"]["PollOption"]
              ] | [
```

### `va.gov:benefits/1.0.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`.

```diff
@@ line 386 @@
              type: string;
          };
-         DocumentUploadSubmissionAttributes: Record<string, never> & components["schemas"]["DocumentUploadStatusAttributes"];
+         DocumentUploadSubmissionAttributes: components["schemas"]["DocumentUploadStatusAttributes"];
          /** @description Error returned from the document validation endpoint. */
          DocumentValidationErrorModel: {
```

### `velopayments.com/2.34.63`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`.

```diff
@@ line 6715 @@
          OnboardedStatusV4_2: string;
          /** @description Base type for all onboarding status changed events */
-         OnboardingStatusChanged: components["schemas"]["PayeeEvent"] & Record<string, never> & {
+         OnboardingStatusChanged: components["schemas"]["PayeeEvent"] & {
              /**
               * @description discriminator enum property added by openapi-typescript
```

### `vmware.local:vrni/1.0.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 2492 @@
              name?: string;
          };
-         AristaSwitchDataSource: Omit<components["schemas"]["SwitchDataSource"], "entity_type">;
+         AristaSwitchDataSource: {
+             entity_type: "AristaSwitchDataSource";
+         } & Omit<components["schemas"]["SwitchDataSource"], "entity_type">;
          AristaSwitchDataSourceRequest: components["schemas"]["SwitchDataSourceRequest"];
          BaseDataSource: {
```

### `youneedabudget.com/1.0.0`

Option sets: `default`, `enum`, `enum-values`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `additional-properties`, `empty-objects-unknown`, `properties-required-by-default`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `read-write-markers`, `enum+enum-values`, `enum+dedupe-enums`, `enum+conditional-enums`, `root-types+root-types-no-schema-prefix`, `root-types+root-types-keep-casing`, `root-types+enum`, `immutable+export-type`, `array-length+immutable`, `read-write-markers+immutable`. The first one's:

Type errors: reference 0, candidate 0. Exports whose types differ: `components`, `operations`, `paths`.

```diff
@@ line 1006 @@
              payee_name?: string;
          };
-         SaveTransaction: unknown & components["schemas"]["SaveTransactionWithOptionalFields"];
+         SaveTransaction: WithRequired<components["schemas"]["SaveTransactionWithOptionalFields"], "account_id" | "date" | "amount">;
          SaveTransactionWithId: {
              id?: string;
```

## Candidate failures (0)

None.

## Timeouts (0)

None.

## Same types, different text (0)

None.

## Reference output doesn't compile (29)

| Document                              | Option sets                                                                                                                                                                                                                                                                                                                                                                            | Type errors, reference → candidate | First reference error                            |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------ |
| `apple.com:sirikit-cloud-media/1.0.2` | `default`, `conditional-enums`, `dedupe-enums`, `export-type`, `immutable`, `empty-objects-unknown`, `array-length`, `path-params-as-types`, `alphabetize`, `exclude-deprecated`, `root-types-no-schema-prefix`, `root-types-keep-casing`, `make-paths-enum`, `generate-path-params`, `enum+dedupe-enums`, `enum+conditional-enums`, `immutable+export-type`, `array-length+immutable` | 10 → 0                             | `line 230: TS2300 Duplicate identifier 'class'.` |
| `apple.com:sirikit-cloud-media/1.0.2` | `enum`, `enum+enum-values`                                                                                                                                                                                                                                                                                                                                                             | 106 → 96                           | `line 230: TS2300 Duplicate identifier 'class'.` |
| `apple.com:sirikit-cloud-media/1.0.2` | `enum-values`                                                                                                                                                                                                                                                                                                                                                                          | 86 → 76                            | `line 230: TS2300 Duplicate identifier 'class'.` |
| `apple.com:sirikit-cloud-media/1.0.2` | `additional-properties`                                                                                                                                                                                                                                                                                                                                                                | 10 → 0                             | `line 276: TS2300 Duplicate identifier 'class'.` |
| `apple.com:sirikit-cloud-media/1.0.2` | `properties-required-by-default`                                                                                                                                                                                                                                                                                                                                                       | 4 → 0                              | `line 230: TS2300 Duplicate identifier 'class'.` |
| `apple.com:sirikit-cloud-media/1.0.2` | `root-types`, `root-types+root-types-keep-casing`                                                                                                                                                                                                                                                                                                                                      | 10 → 0                             | `line 230: TS2300 Duplicate identifier 'class'.` |
| `apple.com:sirikit-cloud-media/1.0.2` | `read-write-markers`, `read-write-markers+immutable`                                                                                                                                                                                                                                                                                                                                   | 10 → 0                             | `line 244: TS2300 Duplicate identifier 'class'.` |
| `apple.com:sirikit-cloud-media/1.0.2` | `root-types+root-types-no-schema-prefix`                                                                                                                                                                                                                                                                                                                                               | 10 → 0                             | `line 230: TS2300 Duplicate identifier 'class'.` |
| `apple.com:sirikit-cloud-media/1.0.2` | `root-types+enum`                                                                                                                                                                                                                                                                                                                                                                      | 106 → 96                           | `line 230: TS2300 Duplicate identifier 'class'.` |

## Reference fails (0)

None.

## Both fail (0)

None.

## Known differences (0)

None.

## Skipped documents (3)

| Document                | Why                          | Detail                                                                                                                                                               |
| ----------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cpy.re:peertube/5.1.0` | Skipped: external references | `https://peertube2.cpy.re/api/v1/config, https://peertube2.cpy.re/api/v1/config/about, https://peertube2.cpy.re/api/v1/video-playlists/privacies and 12 more`        |
| `digitalocean.com/2.0`  | Skipped: external references | `models/domain_record_types.yml#/domain_record_a, models/domain_record_types.yml#/domain_record_aaaa, models/domain_record_types.yml#/domain_record_caa and 22 more` |
| `spotify.com/1.0.0`     | Skipped: external references | `../policies.yaml`                                                                                                                                                   |
