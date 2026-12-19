import { Body, Controller, Header, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { AuthRequest, AuthService, RolesGuard } from './auth.service';
@Controller('api/v1/auth')
export class AuthController {
 constructor(private readonly auth:AuthService){}
 @Post('login') @HttpCode(200) @Header('Cache-Control','no-store')
 login(@Body() body:unknown,@Req() req:AuthRequest){return this.auth.login(body,req.ip);}
 @Post('logout') @HttpCode(204) @UseGuards(RolesGuard)
 logout(@Req() req:AuthRequest){this.auth.logout(req.headers.authorization!.slice(7));}
}
