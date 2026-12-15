import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { config, featureFlags } from './config';
import { analyzePair } from './server/analysisApi';
import { authenticateUser, findAuthenticatedUserById, registerUser } from './services/auth';
import { createSessionToken, parseSessionToken } from './services/authSecurity';
import { buildCalibrationReport } from './services/calibrationTracking';
import { researchCoin, findPreReleaseCoins } from './services/coinResearch';
import { runDeepResearch, isDeepResearchReport } from './services/deepResearch';
import { saveDeepResearchRecord, listSavedDeepResearch } from './services/deepResearchStore';
import { updateAnalysisUserComment, listAnalysisHistory } from './services/analysisStore';
import { buildHistoricalAnalysisVerdict } from './services/historicalAnalysisVerdict';
import { listUserAnalysisFeedback, recordUserAnalysisFeedback } from './services/userAnalysisFeedbackStore';
import { listTrades } from './services/tradeStore';
import { loadSavedFilterPresets } from './services/savedFilterPresets';
import type { AnalyzeRequest } from './types/api';
import type { AuthenticatedUser } from './types/auth';
import type {
  AnalysisMode,
  AssetMarket,
  FinalVerdict,
  HistoricalRange,
  OpenAIConfirmation,
  RiskAppetite,
} from './types/analysis';

const COOKIE = 'hestaa_session';
const EMPTY_CALIBRATION_REPORT = {
  generatedAt: new Date(0).toISOString(), sampleSize: 0, brierScore: null,
  overall: { bucket: 'overall', sampleSize: 0, winRate: null, averageRealizedReturnPct: null, brierScore: null,
    riskAdjusted: { reward_risk_ratio: null, max_drawdown_pct: null, sharpe_like_ratio: null, average_return_pct: null } },
  byMethod: {}, byRegime: {}, byConviction: {}, confidenceBuckets: [],
};

@Controller()
export class ApiController {
  private json(res: Response, body: unknown, status = 200) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(status).json(body);
  }

  private ok(res: Response, data: unknown) { return this.json(res, { ok: true, data }); }
  private fail(res: Response, error: unknown, fallback: string, status = 400) {
    const message = error instanceof Error && error.message.trim() ? error.message : fallback;
    return this.json(res, { ok: false, error: message }, status);
  }

  private async user(req: Request): Promise<AuthenticatedUser | null> {
    const raw = req.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    if (!raw) return null;
    const session = parseSessionToken(decodeURIComponent(raw));
    return session ? findAuthenticatedUserById(session.userId) : null;
  }

  private async withUser(req: Request, res: Response, handler: (user: AuthenticatedUser) => Promise<unknown>, fallback: string, errorStatus = 400) {
    try {
      const user = await this.user(req);
      if (!user) return this.json(res, { ok: false, error: 'Authentication required.' }, 401);
      return this.ok(res, await handler(user));
    } catch (error) { return this.fail(res, error, fallback, errorStatus); }
  }

  private setSession(res: Response, user: AuthenticatedUser) {
    const expiresAt = Date.now() + config.authSessionTtlDays * 86400000;
    const token = createSessionToken({ userId: user.id, expiresAt });
    const secure = process.env.NODE_ENV === 'production';
    res.cookie(COOKIE, token, {
      httpOnly: true, sameSite: secure ? 'none' : 'lax', secure, path: '/',
      expires: new Date(expiresAt),
    });
  }

  @Get('health') health(@Res() res: Response) { return this.ok(res, { status: 'ok' }); }

  @Get('auth/session') async session(@Req() req: Request, @Res() res: Response) {
    try { return this.ok(res, { user: await this.user(req) }); }
    catch (error) { return this.fail(res, error, 'Unable to read session.', 500); }
  }

  @Post('auth/login') async login(@Body() body: Record<string, unknown>, @Res() res: Response) {
    try { const user = await authenticateUser(body); this.setSession(res, user); return this.ok(res, { user }); }
    catch (error) { return this.fail(res, error, 'Login failed.'); }
  }

  @Post('auth/register') async register(@Body() body: Record<string, unknown>, @Res() res: Response) {
    try { const user = await registerUser(body); this.setSession(res, user); return this.ok(res, { user }); }
    catch (error) { return this.fail(res, error, 'Registration failed.'); }
  }

  @Post('auth/logout') logout(@Res() res: Response) {
    res.clearCookie(COOKIE, { httpOnly: true, sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
    return this.json(res, { ok: true });
  }

  @Post('market-analysis') analysis(@Req() req: Request, @Res() res: Response, @Body() body: AnalyzeRequest) {
    return this.withUser(req, res, (user) => analyzePair(body, { userId: user.id }), 'Unknown analysis error.');
  }

  @Post('coin-research') coinResearch(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    return this.withUser(req, res, () => researchCoin(body), 'Coin research failed.');
  }

  @Post('pre-release-coins') preReleaseCoins(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    return this.withUser(req, res, () => findPreReleaseCoins(body), 'Pre-release coin discovery failed.');
  }

  @Post('deep-research') deepResearch(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    return this.withUser(req, res, () => runDeepResearch(body), 'Deep research failed.');
  }

  @Post('deep-research-save') saveResearch(@Req() req: Request, @Res() res: Response, @Body() body: { report?: unknown }) {
    return this.withUser(req, res, async (user) => {
      if (!isDeepResearchReport(body.report)) throw new Error('A valid deep research report is required to save.');
      return saveDeepResearchRecord({ userId: user.id, report: body.report });
    }, 'Unable to save deep research.');
  }

  @Get('deep-research-saved') savedResearch(@Req() req: Request, @Res() res: Response, @Query('limit') limit?: string) {
    return this.withUser(req, res, (user) => listSavedDeepResearch({ userId: user.id, limit: Number(limit) || 12 }), 'Unable to load saved research.', 500);
  }

  @Post('historical-analysis-verdict') historicalVerdict(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    return this.withUser(req, res, (user) => buildHistoricalAnalysisVerdict({ ...body, userId: user.id }), 'Unknown historical analysis error.');
  }

  @Post('analysis-comments') comment(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    return this.withUser(req, res, (user) => updateAnalysisUserComment({ ...body, userId: user.id }), 'Unknown comment error.');
  }

  @Get('analysis-feedback') feedback(@Req() req: Request, @Res() res: Response) {
    return this.withUser(req, res, (user) => listUserAnalysisFeedback(user.id), 'Unknown feedback error.', 500);
  }

  @Post('analysis-feedback') recordFeedback(@Req() req: Request, @Res() res: Response, @Body() body: Record<string, unknown>) {
    return this.withUser(req, res, (user) => recordUserAnalysisFeedback({ ...body, userId: user.id }), 'Unknown feedback error.');
  }

  @Get('calibration-report') calibration(@Req() req: Request, @Res() res: Response) {
    return this.withUser(req, res, async (user) => featureFlags.isCalibrationReportEnabled() ? buildCalibrationReport(user.id) : { ...EMPTY_CALIBRATION_REPORT, featureEnabled: false }, 'Unknown calibration error.', 500);
  }

  @Get('saved-settings') savedSettings(@Req() req: Request, @Res() res: Response, @Query('q') search = '') {
    return this.withUser(req, res, (user) => loadSavedFilterPresets({ userId: user.id, search }), 'Unable to load saved settings.', 500);
  }

  @Get('analysis-history') history(@Req() req: Request, @Res() res: Response, @Query() query: Record<string, string>) {
    const markets = ['crypto', 'forex'];
    const modes = ['single', 'specialist'];
    const risks = ['conservative', 'balanced', 'aggressive'];
    const ranges = ['30d', '90d', '180d'];
    const reviews = ['confirmed', 'caution', 'not_confirmed', 'not_run'];
    const verdicts = ['strong long setup', 'strong short setup', 'moderate long setup', 'moderate short setup', 'range trade only', 'watchlist only', 'no trade'];
    const validDate = (value?: string) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
    return this.withUser(req, res, (user) => listAnalysisHistory({
      userId: user.id,
      limit: 50,
      ...(query.pair ? { pairSearch: query.pair.toUpperCase() } : {}),
      ...(markets.includes(query.market ?? '') ? { marketType: query.market as AssetMarket } : {}),
      ...(modes.includes(query.mode ?? '') ? { mode: query.mode as AnalysisMode } : {}),
      ...(risks.includes(query.risk ?? '') ? { riskAppetite: query.risk as RiskAppetite } : {}),
      ...(ranges.includes(query.historyRange ?? '') ? { historyRange: query.historyRange as HistoricalRange } : {}),
      ...(query.news === 'enabled' || query.news === 'disabled' ? { enableNewsContext: query.news === 'enabled' } : {}),
      ...(verdicts.includes(query.verdict ?? '') ? { finalVerdict: query.verdict as FinalVerdict } : {}),
      ...(reviews.includes(query.review ?? '') ? { openAIConfirmationStatus: query.review as OpenAIConfirmation['status'] } : {}),
      ...(validDate(query.from) ? { createdFrom: new Date(`${validDate(query.from)}T00:00:00`) } : {}),
      ...(validDate(query.to) ? { createdTo: new Date(`${validDate(query.to)}T23:59:59.999`) } : {}),
    }), 'Unable to load analysis history.', 500);
  }
}
