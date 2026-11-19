import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { id } from "ethers";

type DemoOrganisation = "demo-a" | "demo-b";
export type Principal = { id: string; role: "applicant" | "reviewer"; organisation?: DemoOrganisation };
const fixtures = new Map<string, { organisation: DemoOrganisation; active: boolean; representative: string }>([
  ["fixture:demo-a", { organisation: "demo-a", active: true, representative: "applicant-a" }],
  ["fixture:demo-b", { organisation: "demo-b", active: true, representative: "applicant-b" }],
  ["fixture:inactive", { organisation: "demo-a", active: false, representative: "applicant-a" }],
]);

@Injectable()
export class ApplicationIdentity {
  private readonly credentials = new Map<string, Principal>();

  constructor() {
    const file = process.env.M2_CREDENTIALS_FILE;
    if (!file) return;
    const hashes = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
    const principals: Principal[] = [
      { id: "applicant-a", role: "applicant", organisation: "demo-a" },
      { id: "applicant-b", role: "applicant", organisation: "demo-b" },
      { id: "reviewer-a", role: "reviewer" },
      { id: "reviewer-b", role: "reviewer" },
    ];
    for (const principal of principals) {
      const hash = hashes[principal.id];
      if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash) || this.credentials.has(hash)) {
        throw new Error("M2 requires distinct SHA-256 digests for all four synthetic principals");
      }
      this.credentials.set(hash, principal);
    }
  }

  authenticate(header: string | undefined, role?: Principal["role"]): Principal {
    const token = /^Bearer ([a-f0-9]{64})$/.exec(header ?? "")?.[1];
    const principal = token && this.credentials.get(createHash("sha256").update(token).digest("hex"));
    if (!principal) throw new UnauthorizedException();
    if (role && principal.role !== role) throw new ForbiddenException();
    return principal;
  }
}

export function mockKyb(applicantId: string, organisationId: string, evidenceRef: unknown) {
  if (typeof evidenceRef !== "string") throw new BadRequestException("A synthetic evidence reference is required");
  const fixture = fixtures.get(evidenceRef);
  if (!fixture) throw new BadRequestException("Unknown synthetic evidence reference");
  const matchesOrganisation = id(fixture.organisation) === organisationId;
  const businessVerified = matchesOrganisation && fixture.active;
  const representationVerified = matchesOrganisation && fixture.representative === applicantId;
  const result = businessVerified && representationVerified ? "VERIFIED" as const : "FAILED" as const;
  return { result, evidenceRef, businessVerified, representationVerified };
}
